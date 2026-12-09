package expo.modules.schoolreminderjob

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationBehaviorRecord
import expo.modules.notifications.notifications.presentation.builders.ExpoNotificationBuilder
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.service.delegates.ExpoHandlingDelegate
import expo.modules.notifications.service.delegates.ExpoPresentationDelegate
import expo.modules.notifications.service.delegates.SharedPreferencesNotificationCategoriesStore
import expo.modules.notifications.service.interfaces.HandlingDelegate
import expo.modules.notifications.service.interfaces.PresentationDelegate
import org.json.JSONObject

class SchoolNotificationsService : NotificationsService() {
  override fun getPresentationDelegate(context: Context): PresentationDelegate =
    SchoolPresentationDelegate(context)

  override fun getHandlingDelegate(context: Context): HandlingDelegate {
    val expo = ExpoHandlingDelegate(context)
    return object : HandlingDelegate by expo {
      override fun handleNotification(notification: Notification) {
        val request = notification.notificationRequest
        val source = request.content.body?.optString("source")
        if ((source == "school-exam" || source == "school-class") &&
          request.identifier.startsWith("$source:")) {
          // Scheduled school reminders have the same presentation in foreground and background.
          getPresentationDelegate(context).presentNotification(notification, NotificationBehaviorRecord.ALLOW_ALL)
        } else {
          expo.handleNotification(notification)
        }
      }
    }
  }

  override fun handleIntent(context: Context, intent: Intent) {
    if (intent.action == SchoolNotificationPresentation.UPDATE_ACTION) {
      SchoolNotificationPresentation.update(context, intent)
    } else {
      super.handleIntent(context, intent)
    }
  }
}

private class SchoolPresentationDelegate(context: Context) : ExpoPresentationDelegate(context) {
  override fun presentNotification(notification: Notification, behavior: NotificationBehaviorRecord?) {
    val content = notification.notificationRequest.content
    if (content.body?.optString("source") == "school-class" &&
      content.body?.optLong("startAt")?.let { it > 0 && it <= System.currentTimeMillis() } == true) return
    super.presentNotification(notification, behavior)
  }

  override suspend fun createNotification(
    notification: Notification,
    notificationBehavior: NotificationBehaviorRecord?
  ): android.app.Notification = SchoolNotificationPresentation.build(context, notification, notificationBehavior)
}

internal object SchoolNotificationPresentation {
  const val UPDATE_ACTION = "expo.modules.schoolreminderjob.UPDATE_CLASS_NOTIFICATION"
  private const val UPDATE_INTERVAL = 60_000L
  private const val NOTIFICATION_ID = 0

  suspend fun build(
    context: Context,
    notification: Notification,
    behavior: NotificationBehaviorRecord?
  ): android.app.Notification {
    val original = ExpoNotificationBuilder(context, notification, SharedPreferencesNotificationCategoriesStore(context)).apply {
      setAllowedBehavior(behavior)
    }.build()
    val request = notification.notificationRequest
    val content = request.content
    val data = content.body ?: return original
    val capsule = when (data.optString("source")) {
      "school", "school-exam" -> content.title.orEmpty()
      "school-class" -> data.optString("room").ifBlank { "地点待定" }
      else -> return original
    }
    val builder = NotificationCompat.Builder(context, original)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setShortCriticalText(capsule)
      .setRequestPromotedOngoing(true)
      // Older Android versions forbid swiping ongoing notifications.
      .setOngoing(Build.VERSION.SDK_INT >= 34)
      .setOnlyAlertOnce(true)

    if (data.optString("source") == "school-class") {
      val at = data.optLong("at")
      val startAt = data.optLong("startAt")
      val now = System.currentTimeMillis()
      builder.setContentTitle(data.optString("course", content.title.orEmpty()))
      if (startAt > at && at > 0) {
        applyProgress(builder, at, startAt, now)
        if (now < startAt) scheduleUpdate(context, request.identifier, startAt, now)
      }
    }
    return builder.build()
  }

  private fun applyProgress(builder: NotificationCompat.Builder, at: Long, startAt: Long, now: Long) {
    val progress = ((now - at).coerceIn(0L, startAt - at) * 100 / (startAt - at)).toInt()
    builder.setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setProgress(100, progress, false)
      .setStyle(NotificationCompat.ProgressStyle().setStyledByProgress(true).setProgress(progress))
      .setTimeoutAfter((startAt - now).coerceAtLeast(1L))
  }

  private fun scheduleUpdate(context: Context, tag: String, startAt: Long, now: Long) {
    val intent = Intent(context, SchoolNotificationsService::class.java)
      .setAction(UPDATE_ACTION)
      .setData(Uri.parse("xmuc-notification://class").buildUpon().appendPath(tag).build())
    val pending = PendingIntent.getBroadcast(context, 0, intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val alarm = checkNotNull(context.getSystemService(AlarmManager::class.java))
    val next = minOf(now + UPDATE_INTERVAL, startAt)
    if (Build.VERSION.SDK_INT < 31 || alarm.canScheduleExactAlarms()) {
      try {
        alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending)
        return
      } catch (_: SecurityException) { /* Exact alarm access may have just been revoked. */ }
    }
    alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending)
  }

  fun update(context: Context, intent: Intent) {
    val tag = intent.data?.lastPathSegment ?: return
    val manager = checkNotNull(context.getSystemService(NotificationManager::class.java))
    val active = manager.activeNotifications.firstOrNull { it.tag == tag && it.id == NOTIFICATION_ID } ?: return
    val original = active.notification
    val data = JSONObject(original.extras.getString(ExpoNotificationBuilder.EXTRAS_BODY_KEY) ?: return)
    val at = data.optLong("at")
    val startAt = data.optLong("startAt")
    if (at <= 0 || startAt <= at || data.optString("source") != "school-class") return
    val now = System.currentTimeMillis()
    if (now >= startAt) {
      manager.cancel(tag, NOTIFICATION_ID)
      return
    }
    val builder = NotificationCompat.Builder(context, original)
      .setOnlyAlertOnce(true)
      .setShortCriticalText(data.optString("room").ifBlank { "地点待定" })
      .setRequestPromotedOngoing(true)
    applyProgress(builder, at, startAt, now)
    manager.notify(tag, NOTIFICATION_ID, builder.build())
    scheduleUpdate(context, tag, startAt, now)
  }
}
