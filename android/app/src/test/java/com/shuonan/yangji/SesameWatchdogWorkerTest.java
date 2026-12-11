package com.shuonan.yangji;

import org.junit.Test;

import java.util.Calendar;
import java.util.TimeZone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class SesameWatchdogWorkerTest {

    private static long cnTimeMs(int year, int month, int day, int hour, int minute) {
        Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("GMT+08:00"));
        cal.set(Calendar.YEAR, year);
        cal.set(Calendar.MONTH, month - 1);
        cal.set(Calendar.DAY_OF_MONTH, day);
        cal.set(Calendar.HOUR_OF_DAY, hour);
        cal.set(Calendar.MINUTE, minute);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTimeInMillis();
    }

    @Test
    public void deriveIntelSubQuotaMatchesJsFormula() {
        assertEquals(0, SesameWatchdogWorker.deriveIntelSubQuota(0));
        assertEquals(1, SesameWatchdogWorker.deriveIntelSubQuota(1));
        assertEquals(1, SesameWatchdogWorker.deriveIntelSubQuota(3));
        assertEquals(1, SesameWatchdogWorker.deriveIntelSubQuota(6));
        assertEquals(3, SesameWatchdogWorker.deriveIntelSubQuota(15));
        assertEquals(10, SesameWatchdogWorker.deriveIntelSubQuota(40));
        assertEquals(25, SesameWatchdogWorker.deriveIntelSubQuota(100));
    }

    @Test
    public void quietHoursRespectsCrossMidnightCnWindow() {
        long at0654 = cnTimeMs(2026, 12, 12, 6, 54);
        long at2230 = cnTimeMs(2026, 12, 12, 22, 30);
        long at2355 = cnTimeMs(2026, 12, 12, 23, 55);
        long at0800 = cnTimeMs(2026, 12, 12, 8, 0);
        long at1435 = cnTimeMs(2026, 12, 12, 14, 35);

        assertTrue(SesameWatchdogWorker.isWithinQuietHoursCn(at0654, true, "22:30", "08:00"));
        assertTrue(SesameWatchdogWorker.isWithinQuietHoursCn(at2230, true, "22:30", "08:00"));
        assertTrue(SesameWatchdogWorker.isWithinQuietHoursCn(at2355, true, "22:30", "08:00"));
        assertFalse(SesameWatchdogWorker.isWithinQuietHoursCn(at0800, true, "22:30", "08:00"));
        assertFalse(SesameWatchdogWorker.isWithinQuietHoursCn(at1435, true, "22:30", "08:00"));
        assertFalse(SesameWatchdogWorker.isWithinQuietHoursCn(at0654, false, "22:30", "08:00"));
    }

    @Test
    public void officialP0FilterBlocksCommentaryAndAllowsRealizedFacts() {
        assertFalse(SesameWatchdogWorker.isRealOfficialP0(
            "美银：等到美联储恐慌性转向降息 才是买入风险资产的时机",
            "美国银行策略师称投资者应等待信号。"
        ));
        assertFalse(SesameWatchdogWorker.isRealOfficialP0(
            "富国银行：美联储宣布降息25个基点才算真正转向",
            ""
        ));
        assertFalse(SesameWatchdogWorker.isRealOfficialP0(
            "知情人士透露：美联储决定下周降息50个基点",
            ""
        ));
        assertFalse(SesameWatchdogWorker.isRealOfficialP0(
            "高盛称美联储今年或降息三次，建议逢低配置纳斯达克",
            "高盛研报预计年内下调利率。"
        ));

        assertTrue(SesameWatchdogWorker.isRealOfficialP0(
            "美联储宣布降息25个基点",
            "美联储FOMC会议宣布下调联邦基金利率25个基点。高盛分析师称本次降息符合预期。"
        ));
        assertTrue(SesameWatchdogWorker.isRealOfficialP0(
            "中国央行宣布降准0.5个百分点并下调LPR利率10个基点",
            "人民银行决定全面降准释放长期流动性。"
        ));
        assertTrue(SesameWatchdogWorker.isRealOfficialP0(
            "美国11月核心CPI同比公布值3.4%超预期反弹",
            "美国劳工部公布最新CPI数据高于市场预期。"
        ));
    }
}
