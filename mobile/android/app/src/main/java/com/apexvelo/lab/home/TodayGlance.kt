package com.apexvelo.lab.home

import org.json.JSONObject

/**
 * What the home-screen widget shows, worked out from the last picture the app left (src/native-home.js): the day's
 * readiness with its figures, and the session of the plan for each coming day. The widget is redrawn while the app
 * is closed, so the day is looked up again every time: yesterday's readiness is never shown as today's.
 */
data class TodayGlance(
    val level: String,
    val readiness: String,
    val figures: String,
    val title: String,
    val meta: String,
    val canStart: Boolean,
) {
    companion object {
        /** `today` is the local day, yyyy-MM-dd. A missing or unreadable picture gives the plain "open the app" card. */
        fun of(json: String?, today: String): TodayGlance {
            val o = try { JSONObject(json ?: "{}") } catch (e: Exception) { JSONObject() }
            val r = o.optJSONObject("readiness")
            val fresh = r != null && o.optString("day") == today
            val session = o.optJSONObject("sessions")?.optJSONObject(today)
            val loaded = o.optJSONObject("loaded")
            val rest = session?.optBoolean("rest") == true
            val shown = session ?: loaded
            return TodayGlance(
                level = if (fresh) r!!.optString("level", "none") else "none",
                readiness = if (fresh) r!!.optString("label") else if (r != null) "Open for today\u2019s readiness" else "",
                figures = if (fresh) o.optString("figures") else "",
                title = shown?.optString("title").orEmpty().ifEmpty { "Apex Velo" },
                meta = shown?.optString("meta").orEmpty().ifEmpty { "Open the app to pick a workout" },
                canStart = !rest,
            )
        }
    }
}
