package com.apexvelo.lab.home

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TodayGlanceTest {
    private val picture = """{"day":"2026-12-26","readiness":{"level":"amber","label":"Go easier"},"figures":"Sleep 7:00 · HRV 58",
        "sessions":{"2026-12-26":{"title":"Threshold 2 × 20","meta":"60 min · planned today"},"2026-12-27":{"title":"Rest day","meta":"Nothing planned","rest":true}},
        "loaded":{"title":"Sweet spot 5 × 5","meta":"46 min"}}"""

    @Test fun showsReadinessAndThePlannedSession() {
        val g = TodayGlance.of(picture, "2026-12-26")
        assertEquals("amber", g.level); assertEquals("Go easier", g.readiness); assertEquals("Sleep 7:00 · HRV 58", g.figures)
        assertEquals("Threshold 2 × 20", g.title); assertEquals("60 min · planned today", g.meta); assertTrue(g.canStart)
    }

    @Test fun theNextDayHasItsOwnSessionAndNoOldReadiness() {
        val g = TodayGlance.of(picture, "2026-12-27")
        assertEquals("none", g.level); assertEquals("Open for today\u2019s readiness", g.readiness); assertEquals("", g.figures)
        assertEquals("Rest day", g.title); assertFalse(g.canStart)
    }

    @Test fun withoutAPlannedDayItOffersTheLoadedWorkout() {
        val g = TodayGlance.of(picture, "2027-01-20")
        assertEquals("Sweet spot 5 × 5", g.title); assertEquals("46 min", g.meta); assertTrue(g.canStart)
    }

    @Test fun nothingSavedOrUnreadable() {
        for (json in listOf(null, "", "not json", "{}")) {
            val g = TodayGlance.of(json, "2026-12-26")
            assertEquals("Apex Velo", g.title); assertEquals("", g.readiness); assertEquals("none", g.level); assertTrue(g.canStart)
        }
    }
}
