package com.apexvelo.lab.plugins

import android.os.Build
import android.view.HapticFeedbackConstants
import com.apexvelo.lab.home.TodayWidget
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * What the page needs from the phone's home screen and motor (src/native-home.js is the JS side): `glance` stores
 * the widget's content, `haptic` gives a short touch response, following the phone's own touch-feedback setting.
 */
@CapacitorPlugin(name = "ApexHome")
class ApexHomePlugin : Plugin() {
    @PluginMethod
    fun glance(call: PluginCall) {
        val data = call.getObject("data") ?: return call.reject("data missing")
        try {
            TodayWidget.save(context, data.toString())
            call.resolve()
        } catch (e: Exception) {
            call.reject(e.message ?: e.toString())
        }
    }

    @PluginMethod
    fun haptic(call: PluginCall) {
        val kind = when (call.getString("kind")) {
            "confirm" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
            else -> HapticFeedbackConstants.CONTEXT_CLICK
        }
        activity.runOnUiThread { bridge.webView?.performHapticFeedback(kind) }
        call.resolve()
    }
}
