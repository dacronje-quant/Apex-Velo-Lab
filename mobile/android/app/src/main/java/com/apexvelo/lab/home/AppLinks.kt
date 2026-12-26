package com.apexvelo.lab.home

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import com.apexvelo.lab.MainActivity
import com.apexvelo.lab.R

/**
 * The app's own links (apexvelo://open/...), used by the widget and by the launcher shortcuts and handled in
 * src/native-home.js. They are explicit intents: the manifest does not offer them to web pages or other apps.
 */
object AppLinks {
    const val HOST = "open"

    fun intent(ctx: Context, place: String): Intent = Intent(ctx, MainActivity::class.java)
        .setAction(Intent.ACTION_VIEW)
        .setData(Uri.parse("apexvelo://$HOST/$place"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    fun pending(ctx: Context, place: String): PendingIntent = PendingIntent.getActivity(
        ctx, place.hashCode(), intent(ctx, place), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /**
     * Android starts an app again from Recents with the intent it was first opened with. Such a repeat of a
     * widget or shortcut tap must not start a ride by itself, so it becomes a plain launch.
     */
    @JvmStatic
    fun withoutRepeat(intent: Intent?, restored: Boolean): Intent? {
        if (intent?.data?.host != HOST) return intent
        val fromRecents = intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        return if (restored || fromRecents) Intent(Intent.ACTION_MAIN).setComponent(intent.component) else intent
    }

    /** Long press on the app icon: Start ride, Ask the coach, Activity. */
    @JvmStatic
    fun publishShortcuts(ctx: Context) {
        val items = listOf(
            Triple("start", R.string.shortcut_start, R.drawable.ic_shortcut_start),
            Triple("coach", R.string.shortcut_coach, R.drawable.ic_shortcut_coach),
            Triple("activity", R.string.shortcut_activity, R.drawable.ic_shortcut_activity),
        )
        try {
            ShortcutManagerCompat.setDynamicShortcuts(ctx, items.mapIndexed { i, (place, label, icon) ->
                ShortcutInfoCompat.Builder(ctx, place)
                    .setShortLabel(ctx.getString(label))
                    .setIcon(IconCompat.createWithResource(ctx, icon))
                    .setIntent(intent(ctx, place))
                    .setRank(i)
                    .build()
            })
        } catch (e: Exception) {
            // A launcher without shortcuts, or its rate limit: the app works the same without them.
        }
    }
}
