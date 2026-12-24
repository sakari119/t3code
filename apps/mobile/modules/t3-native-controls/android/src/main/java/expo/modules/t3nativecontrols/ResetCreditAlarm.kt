package expo.modules.t3nativecontrols

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

// One wake-up covers all accounts with the same expiry. Only JS can redeem a credit.
internal object ResetCreditAlarm {
  private const val LEAD_MS = 300000L

  private fun store(context: Context) =
    context.getSharedPreferences("reset-credit-alarms", Context.MODE_PRIVATE)

  private fun alarms(context: Context) = requireNotNull(context.getSystemService(AlarmManager::class.java))

  fun allowed(context: Context): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms(context).canScheduleExactAlarms()

  fun request(context: Context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !allowed(context)) {
      context.startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
        Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
  }

  private fun operation(context: Context, expiry: Long): PendingIntent {
    val intent = Intent(context, ResetCreditService::class.java).setAction("reset-credit.$expiry")
    return PendingIntent.getService(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
  }

  private fun schedule(context: Context, expiry: Long) {
    alarms(context).setExactAndAllowWhileIdle(
      AlarmManager.RTC_WAKEUP, expiry - LEAD_MS, operation(context, expiry))
  }

  @Synchronized
  fun pending(context: Context): Map<String, Long> {
    val prefs = store(context)
    val now = System.currentTimeMillis()
    val entries = prefs.all.mapValues { it.value as Long }
    for ((id, expiry) in entries) {
      if (expiry <= now) prefs.edit().remove(id).apply()
    }
    return entries.filterValues { it > now }
  }

  @Synchronized
  fun enable(context: Context, id: String, expiry: Long): Boolean {
    if (expiry <= System.currentTimeMillis() || !allowed(context)) return false
    schedule(context, expiry)
    return store(context).edit().putLong(id, expiry).commit()
  }

  // Persist the claim before sending a request. A second wake-up cannot repeat it.
  @Synchronized
  fun remove(context: Context, id: String, claim: Boolean): Boolean {
    val prefs = store(context)
    val expiry = prefs.getLong(id, 0L)
    val remaining = expiry - System.currentTimeMillis()
    if (expiry == 0L || (claim && remaining !in 1L..LEAD_MS)) return false
    if (!prefs.edit().remove(id).commit()) return false
    if (!pending(context).containsValue(expiry)) alarms(context).cancel(operation(context, expiry))
    return true
  }

  @Synchronized
  fun restore(context: Context) {
    if (allowed(context)) pending(context).values.toSet().forEach { schedule(context, it) }
  }
}

class ResetCreditReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    ResetCreditAlarm.restore(context)
  }
}

class ResetCreditService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig =
    HeadlessJsTaskConfig("T3ResetCredit", Arguments.createMap(), 120000L, true)
}
