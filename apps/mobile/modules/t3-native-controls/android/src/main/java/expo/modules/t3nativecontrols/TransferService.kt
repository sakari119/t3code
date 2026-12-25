package expo.modules.t3nativecontrols

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/** Keep the existing transfer clients alive without passing signed URLs to another process. */
class TransferService : Service() {
  companion object {
    private const val CHANNEL = "t3-transfers"
    private const val NOTIFICATION = 7344
    private val main = Handler(Looper.getMainLooper())
    private val active = mutableSetOf<String>()
    private var service: TransferService? = null

    fun begin(context: Context, id: String): Unit = synchronized(active) {
      if (!active.add(id) || active.size > 1) return@synchronized
      try {
        val started = ContextCompat.startForegroundService(context, Intent(context, TransferService::class.java))
        if (started == null) active.remove(id)
      } catch (_: IllegalStateException) {
        // Android can refuse a start if the activity already left the foreground.
        active.remove(id)
      } catch (_: SecurityException) {
        active.remove(id)
      }
    }

    fun end(id: String) {
      synchronized(active) {
        if (!active.remove(id) || active.isNotEmpty()) return
      }
      main.post { service?.stopIfIdle() }
    }
  }

  override fun onBind(intent: Intent?) = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    service = this
    val title = getString(R.string.t3_file_transfers)
    if (Build.VERSION.SDK_INT >= 26) {
      getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_LOW)
      )
    }
    val notification = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.stat_sys_download)
      .setContentTitle(applicationInfo.loadLabel(packageManager))
      .setContentText(title)
      .setCategory(Notification.CATEGORY_PROGRESS)
      .setOngoing(true)
      .setSilent(true)
      .setProgress(0, 0, true)
    packageManager.getLaunchIntentForPackage(packageName)?.let {
      notification.setContentIntent(PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE))
    }
    try {
      ServiceCompat.startForeground(
        this, NOTIFICATION, notification.build(),
        if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
      )
      stopIfIdle()
    } catch (_: IllegalStateException) {
      stopSelf(startId)
    } catch (_: SecurityException) {
      stopSelf(startId)
    }
    return START_NOT_STICKY
  }

  private fun stopIfIdle() = synchronized(active) {
    // A short request can finish before Android calls onStartCommand.
    if (active.isEmpty()) {
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf()
    }
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    synchronized(active) { active.clear() }
    stopSelf()
  }

  override fun onDestroy() {
    if (service === this) service = null
    super.onDestroy()
  }
}
