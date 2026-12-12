package com.shuonan.yangji;

import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.security.keystore.StrongBoxUnavailableException;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.security.KeyStore;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * SesameKeystorePlugin — 把「保管密钥的密钥」交给 Android Keystore 硬件保管
 *
 * 为什么需要它：Web 层（secureKeyStore）已经把 API Key 做了 AES-GCM 三层分离，
 * 但包装密钥本身仍以原始字节存在 IndexedDB 里。设备被完全控制时，那枚密钥能被读走。
 *
 * 这里改用 AndroidKeyStore 生成的 AES-256 密钥来包裹那枚包装密钥：私钥材料由 TEE
 * （可用时 StrongBox）持有，**任何 Java/JS 代码都读不到它的字节**，只能请求它做
 * encrypt/decrypt。于是「拿到 IndexedDB 备份」不再等于「拿到 Key」。
 *
 * 诚实边界（同样写进 README）：
 *   ✅ 防住：IndexedDB / 文件系统备份被拷走、adb backup、root 后直接读数据库文件
 *   ❌ 防不住：应用进程被注入、设备解锁状态下的内存抓取
 *
 * 传输格式：base64( iv(12B) || ciphertext+GCM tag )，与 Web 层实现保持一致的分段思路。
 */
@CapacitorPlugin(name = "SesameKeystore")
public class SesameKeystorePlugin extends Plugin {

    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "sesame_keyvault_v1";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int GCM_TAG_BITS = 128;
    private static final int IV_BYTES = 12;
    /** 当前使用的安全等级：strongbox / tee / software / unavailable */
    private static volatile String securityLevel = "unavailable";

    private KeyStore loadKeyStore() throws Exception {
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        return ks;
    }

    /**
     * 取得（或首次创建）Keystore 内的 AES 密钥。
     * 优先申请 StrongBox（独立安全芯片），不支持时回退到 TEE。
     */
    private SecretKey ensureKey(boolean allowStrongBox) throws Exception {
        KeyStore ks = loadKeyStore();
        if (ks.containsAlias(KEY_ALIAS)) {
            java.security.Key existing = ks.getKey(KEY_ALIAS, null);
            if (existing instanceof SecretKey) return (SecretKey) existing;
        }

        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE);
        KeyGenParameterSpec.Builder builder = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                // 每次加密都要求新的随机 IV，避免 nonce 复用
                .setRandomizedEncryptionRequired(true)
                // 不做生物识别门控：否则后台保活/定时任务读到 Key 时会弹窗，破坏自动化
                .setUserAuthenticationRequired(false);

        if (allowStrongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            builder.setIsStrongBoxBacked(true);
            try {
                generator.init(builder.build());
                SecretKey key = generator.generateKey();
                securityLevel = "strongbox";
                return key;
            } catch (StrongBoxUnavailableException e) {
                // 设备没有独立安全芯片：清掉可能残留的别名后回退
                try {
                    KeyStore cleanup = loadKeyStore();
                    if (cleanup.containsAlias(KEY_ALIAS)) cleanup.deleteEntry(KEY_ALIAS);
                } catch (Exception ignored) {
                    // 忽略清理失败，下面的回退会重新创建
                }
            }
        }

        generator.init(builder.setIsStrongBoxBacked(false).build());
        SecretKey key = generator.generateKey();
        securityLevel = "tee";
        return key;
    }

    private SecretKey keyOrFail(PluginCall call) {
        try {
            return ensureKey(true);
        } catch (Exception e) {
            securityLevel = "unavailable";
            call.reject("keystore unavailable: " + e.getMessage());
            return null;
        }
    }

    /** 加密：入参 data 为 base64 明文，出参 data 为 base64(iv || ciphertext) */
    @PluginMethod
    public void encrypt(PluginCall call) {
        String plain = call.getString("data");
        if (plain == null) {
            call.reject("data is required");
            return;
        }
        SecretKey key = keyOrFail(call);
        if (key == null) return;
        try {
            byte[] raw = Base64.decode(plain, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] iv = cipher.getIV();
            byte[] encrypted = cipher.doFinal(raw);

            byte[] packed = new byte[iv.length + encrypted.length];
            System.arraycopy(iv, 0, packed, 0, iv.length);
            System.arraycopy(encrypted, 0, packed, iv.length, encrypted.length);

            JSObject ret = new JSObject();
            ret.put("data", Base64.encodeToString(packed, Base64.NO_WRAP));
            ret.put("level", securityLevel);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("encrypt failed: " + e.getMessage());
        }
    }

    /** 解密：入参 data 为 base64(iv || ciphertext) */
    @PluginMethod
    public void decrypt(PluginCall call) {
        String packedB64 = call.getString("data");
        if (packedB64 == null) {
            call.reject("data is required");
            return;
        }
        SecretKey key = keyOrFail(call);
        if (key == null) return;
        try {
            byte[] packed = Base64.decode(packedB64, Base64.NO_WRAP);
            if (packed.length <= IV_BYTES) {
                call.reject("ciphertext too short");
                return;
            }
            byte[] iv = Arrays.copyOfRange(packed, 0, IV_BYTES);
            byte[] cipherText = Arrays.copyOfRange(packed, IV_BYTES, packed.length);

            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] plain = cipher.doFinal(cipherText);

            JSObject ret = new JSObject();
            ret.put("data", Base64.encodeToString(plain, Base64.NO_WRAP));
            ret.put("level", securityLevel);
            call.resolve(ret);
        } catch (Exception e) {
            // 密钥失效（换机、清数据、系统升级）→ 让上层走「要求重新填写」
            call.reject("decrypt failed: " + e.getMessage());
        }
    }

    /** 供 JS 判断当前是否具备硬件背书，以及处于哪一档 */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            KeyStore ks = loadKeyStore();
            boolean hasKey = ks.containsAlias(KEY_ALIAS);
            if (hasKey && "unavailable".equals(securityLevel)) {
                // 已存在密钥但等级未探明（冷启动），先做一次轻量探测
                ensureKey(true);
            }
            ret.put("available", true);
            ret.put("level", hasKey ? securityLevel : "unavailable");
            ret.put("hasKey", hasKey);
            ret.put("apiLevel", Build.VERSION.SDK_INT);
            call.resolve(ret);
        } catch (Exception e) {
            ret.put("available", false);
            ret.put("level", "unavailable");
            ret.put("hasKey", false);
            call.resolve(ret);
        }
    }

    /** 清空硬件密钥（用于「彻底清除本机密钥」这类显式操作） */
    @PluginMethod
    public void reset(PluginCall call) {
        try {
            KeyStore ks = loadKeyStore();
            if (ks.containsAlias(KEY_ALIAS)) ks.deleteEntry(KEY_ALIAS);
            securityLevel = "unavailable";
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("reset failed: " + e.getMessage());
        }
    }
}
