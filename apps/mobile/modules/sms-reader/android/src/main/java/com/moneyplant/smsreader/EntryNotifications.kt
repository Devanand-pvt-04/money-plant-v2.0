package com.moneyplant.smsreader

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * CAP-13 (decision 0059): the notification for a captured entry, asking what
 * Review would ask. Buttons with an `answer` go to EntryAnswerReceiver, which
 * hands the answer to the capture task without opening the app; buttons with
 * a `uri` open that screen. Posting again with the same entry id replaces the
 * notification in place (the AI guess).
 */
object EntryNotifications {
  private const val CHANNEL_ID = "entries"
  private const val TAG = "entry"
  private const val ID = 1

  data class Action(val label: String, val answer: String?, val categoryId: String?, val uri: String?)

  fun canPost(context: Context): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return false
    return NotificationManagerCompat.from(context).areNotificationsEnabled()
  }

  // canPost checks the notification permission first.
  @SuppressLint("MissingPermission")
  fun post(
    context: Context,
    entryId: String,
    title: String,
    text: String,
    tapUri: String,
    actions: List<Action>,
    showOnLockScreen: Boolean,
  ): Boolean {
    if (!canPost(context)) return false
    ensureChannel(context)
    val builder = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(smallIcon(context))
      .setContentTitle(title)
      .setContentText(text)
      .setStyle(NotificationCompat.BigTextStyle().bigText(text))
      .setContentIntent(openIntent(context, tapUri, entryId.hashCode()))
      .setAutoCancel(true)
      .setOnlyAlertOnce(true)
      .setCategory(NotificationCompat.CATEGORY_STATUS)
      .setVisibility(if (showOnLockScreen) NotificationCompat.VISIBILITY_PUBLIC else NotificationCompat.VISIBILITY_PRIVATE)
    if (!showOnLockScreen) {
      // Amounts and payees stay off the lock screen.
      builder.setPublicVersion(
        NotificationCompat.Builder(context, CHANNEL_ID)
          .setSmallIcon(smallIcon(context))
          .setContentTitle("New entry to check")
          .build(),
      )
    }
    // Android shows at most three buttons.
    actions.take(3).forEachIndexed { index, action ->
      val requestCode = entryId.hashCode() * 31 + index + 1
      val intent = if (action.answer != null) answerIntent(context, entryId, action, requestCode) else openIntent(context, action.uri ?: tapUri, requestCode)
      builder.addAction(0, action.label, intent)
    }
    NotificationManagerCompat.from(context).notify(TAG + ":" + entryId, ID, builder.build())
    return true
  }

  /** One notification for the entries past the day's limit, opening Review. */
  fun postSummary(context: Context, title: String, text: String, tapUri: String): Boolean = post(context, "summary", title, text, tapUri, emptyList(), true)

  fun cancel(context: Context, entryId: String) {
    NotificationManagerCompat.from(context).cancel(TAG + ":" + entryId, ID)
  }

  private fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "New entries", NotificationManager.IMPORTANCE_DEFAULT))
  }

  private fun smallIcon(context: Context): Int {
    // The icon expo-notifications uses when one is configured, else the app's.
    val configured = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    return if (configured != 0) configured else context.applicationInfo.icon
  }

  private fun openIntent(context: Context, uri: String, requestCode: Int): PendingIntent {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uri))
      .setPackage(context.packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun answerIntent(context: Context, entryId: String, action: Action, requestCode: Int): PendingIntent {
    val intent = Intent(context, EntryAnswerReceiver::class.java)
      .putExtra(EntryAnswerReceiver.EXTRA_ENTRY, entryId)
      .putExtra(EntryAnswerReceiver.EXTRA_ANSWER, action.answer)
      .putExtra(EntryAnswerReceiver.EXTRA_CATEGORY, action.categoryId)
    return PendingIntent.getBroadcast(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }
}
