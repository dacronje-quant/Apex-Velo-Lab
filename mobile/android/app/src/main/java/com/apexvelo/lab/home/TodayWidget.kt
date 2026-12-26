package com.apexvelo.lab.home

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.view.View
import android.widget.RemoteViews
import com.apexvelo.lab.R
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** The "Today" home-screen widget: readiness, today's session and a start button. See TodayGlance for the content. */
class TodayWidget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, manager: AppWidgetManager, ids: IntArray) {
        val views = views(ctx)
        for (id in ids) manager.updateAppWidget(id, views)
    }

    companion object {
        private const val PREFS = "apex_home"
        private const val KEY = "glance"

        /** Keeps the app's latest picture and redraws every widget on the home screen. */
        fun save(ctx: Context, json: String) {
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply()
            val manager = AppWidgetManager.getInstance(ctx) ?: return // no widgets on this device
            val ids = manager.getAppWidgetIds(ComponentName(ctx, TodayWidget::class.java))
            if (ids.isNotEmpty()) manager.updateAppWidget(ids, views(ctx))
        }

        private fun views(ctx: Context): RemoteViews {
            val json = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
            val g = TodayGlance.of(json, SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date()))
            return RemoteViews(ctx.packageName, R.layout.widget_today).apply {
                setViewVisibility(R.id.widget_readiness_row, if (g.readiness.isEmpty()) View.GONE else View.VISIBLE)
                setTextViewText(R.id.widget_readiness, g.readiness)
                setImageViewResource(R.id.widget_dot, when (g.level) {
                    "green" -> R.drawable.widget_dot_green
                    "amber" -> R.drawable.widget_dot_amber
                    "red" -> R.drawable.widget_dot_red
                    else -> R.drawable.widget_dot_none
                })
                setTextViewText(R.id.widget_figures, g.figures)
                setTextViewText(R.id.widget_title, g.title)
                setTextViewText(R.id.widget_meta, g.meta)
                setViewVisibility(R.id.widget_start, if (g.canStart) View.VISIBLE else View.GONE)
                setOnClickPendingIntent(R.id.widget_root, AppLinks.pending(ctx, "today"))
                setOnClickPendingIntent(R.id.widget_start, AppLinks.pending(ctx, "start"))
            }
        }
    }
}
