package dev.taskdesk.mobile

import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.ActivityOptionsCompat
import com.google.android.gms.auth.api.phone.SmsRetriever
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Status
import dev.taskdesk.mobile.vault.SmsConsent
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** SmsConsent must route prompts to the recreated Activity's launcher and drop destroyed launchers. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SmsConsentTest {
    private val gmsComponent = ComponentName("com.google.android.gms", "com.google.android.gms.auth.api.phone.ui.UserConsentPromptActivity")

    private class RecordingLauncher : ActivityResultLauncher<Intent>() {
        val launched = mutableListOf<Intent>()
        override fun launch(input: Intent, options: ActivityOptionsCompat?) { launched += input }
        override fun unregister() {}
        override val contract: ActivityResultContract<Intent, *> = ActivityResultContracts.StartActivityForResult()
    }

    @Before
    fun setUp() {
        val app = RuntimeEnvironment.getApplication()
        SmsConsent.reset(app)
        shadowOf(app).grantPermissions(SmsRetriever.SEND_PERMISSION)
        val pm = shadowOf(app.packageManager)
        pm.addOrUpdateActivity(ActivityInfo().apply {
            packageName = gmsComponent.packageName
            name = gmsComponent.className
        })
        pm.addIntentFilterForActivity(gmsComponent, IntentFilter("dev.taskdesk.test.SMS_CONSENT"))
    }

    @After
    fun tearDown() {
        SmsConsent.reset(RuntimeEnvironment.getApplication())
    }

    private fun sendConsentBroadcast() {
        val consent = Intent("dev.taskdesk.test.SMS_CONSENT").apply {
            component = gmsComponent
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
        val broadcast = Intent(SmsRetriever.SMS_RETRIEVED_ACTION).apply {
            putExtra(SmsRetriever.EXTRA_STATUS, Status(CommonStatusCodes.SUCCESS))
            putExtra(SmsRetriever.EXTRA_CONSENT_INTENT, consent)
        }
        RuntimeEnvironment.getApplication().sendBroadcast(broadcast)
        shadowOf(RuntimeEnvironment.getApplication().mainLooper).idle()
    }

    @Test
    fun `recreating the activity routes consent prompts to the new launcher`() {
        val app = RuntimeEnvironment.getApplication()
        val firstLauncher = RecordingLauncher()
        SmsConsent.attach(firstLauncher)
        SmsConsent.listen(app)

        // Simulate Activity recreation while still inside the 4-minute listeningUntil window.
        SmsConsent.detach(firstLauncher)
        val secondLauncher = RecordingLauncher()
        SmsConsent.attach(secondLauncher)
        SmsConsent.listen(app)

        sendConsentBroadcast()

        assertTrue("destroyed activity launcher must not be called", firstLauncher.launched.isEmpty())
        assertEquals(1, secondLauncher.launched.size)
        val flags = secondLauncher.launched.single().flags
        assertEquals(0, flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION))
    }

    @Test
    fun `detaching an older launcher after a newer one attached keeps the newer launcher`() {
        val app = RuntimeEnvironment.getApplication()
        val firstLauncher = RecordingLauncher()
        SmsConsent.attach(firstLauncher)
        SmsConsent.listen(app)

        val secondLauncher = RecordingLauncher()
        SmsConsent.attach(secondLauncher)
        // Out-of-order onDestroy of the previous Activity must not clear the new launcher.
        SmsConsent.detach(firstLauncher)

        sendConsentBroadcast()

        assertTrue(firstLauncher.launched.isEmpty())
        assertEquals(1, secondLauncher.launched.size)
    }

    @Test
    fun `detaching the active launcher drops it so destroyed activities are not invoked`() {
        val app = RuntimeEnvironment.getApplication()
        val launcher = RecordingLauncher()
        SmsConsent.attach(launcher)
        SmsConsent.listen(app)
        SmsConsent.detach(launcher)

        sendConsentBroadcast()

        assertTrue(launcher.launched.isEmpty())
    }
}
