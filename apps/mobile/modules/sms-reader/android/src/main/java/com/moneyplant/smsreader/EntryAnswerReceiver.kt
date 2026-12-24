package com.moneyplant.smsreader

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Bundle

/**
 * A one-tap answer on an entry's notification (CAP-13): Looks right, Not
 * mine, Spent or a category. Not exported, so only the app's own
 * notifications reach it. Removes the notification and hands the answer to
 * the capture task, which saves it on the phone and syncs. A tap on a
 * notification action puts the app on Android's temporary allowlist, so
 * starting the service from here is allowed.
 */
class EntryAnswerReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val entryId = intent.getStringExtra(EXTRA_ENTRY) ?: return
    val answer = intent.getStringExtra(EXTRA_ANSWER) ?: return
    EntryNotifications.cancel(context, entryId)
    val extras = Bundle().apply {
      putString("kind", "answer")
      putString("entryId", entryId)
      putString("answer", answer)
      intent.getStringExtra(EXTRA_CATEGORY)?.let { putString("categoryId", it) }
      putDouble("receivedAt", System.currentTimeMillis().toDouble())
    }
    CaptureTaskService.start(context, extras)
  }

  companion object {
    const val EXTRA_ENTRY = "entryId"
    const val EXTRA_ANSWER = "answer"
    const val EXTRA_CATEGORY = "categoryId"
  }
}
