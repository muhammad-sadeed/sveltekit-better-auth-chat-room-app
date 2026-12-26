package com.muhammadsadeed.p2pchat

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.os.Build
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import com.muhammadsadeed.p2pchat.core.R
import com.muhammadsadeed.p2pchat.core.openApp

/** Home-screen widget: "New room" / "Join room". */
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
            setOnClickPendingIntent(R.id.widget_new_room, openApp(context, "/?action=create"))
            setOnClickPendingIntent(R.id.widget_join_room, openApp(context, "/?action=join"))
        }
}
