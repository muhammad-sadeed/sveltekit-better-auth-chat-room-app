package com.muhammadsadeed.p2pchat

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import com.google.androidbrowserhelper.trusted.LauncherActivity

/** Home-screen widget: "New room" / "Join room" open the TWA with an `action` query param. */
class ChatWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val views = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Narrow widgets drop the title so the buttons keep their full labels.
            RemoteViews(mapOf(SizeF(0f, 0f) to views(context, showTitle = false), SizeF(300f, 0f) to views(context, showTitle = true)))
        } else {
            views(context, showTitle = true)
        }
        manager.updateAppWidget(ids, views)
    }

    private fun views(context: Context, showTitle: Boolean) =
        RemoteViews(context.packageName, R.layout.widget_chat).apply {
            setViewVisibility(R.id.widget_title, if (showTitle) View.VISIBLE else View.INVISIBLE)
            setOnClickPendingIntent(R.id.widget_new_room, launch(context, "create", 1))
            setOnClickPendingIntent(R.id.widget_join_room, launch(context, "join", 2))
        }

    private fun launch(context: Context, action: String, requestCode: Int): PendingIntent {
        // LauncherActivity uses the intent's data URI as the launch URL. CLEAR_TASK restarts
        // the TWA task so the new URL is loaded even if the app is already open.
        val intent = Intent(context, LauncherActivity::class.java)
            .setAction(Intent.ACTION_VIEW)
            .setData(AppLinks.twa(action))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }
}
