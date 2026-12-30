package dev.taskdesk.mobile.ui

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import dev.taskdesk.mobile.I18n
import dev.taskdesk.mobile.Lang
import dev.taskdesk.mobile.Pairing
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.ProviderUsage
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.net.InetAddress
import java.net.ServerSocket
import kotlin.concurrent.thread

/** A provider's sign-in the server refuses: the box ends its loading, says why in the app's language and offers the
 *  sign-in again, as the web does (web/ProviderWizard.tsx). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SignInRefusedTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))

    @Before fun start() {
        val body = "{\"error\":\"The sign-in is the person’s own.\"}".toByteArray()
        val head = "HTTP/1.1 403 Forbidden\r\ncontent-type: application/json\r\ncontent-length: ${body.size}\r\nconnection: close\r\n\r\n".toByteArray()
        thread(isDaemon = true) {
            while (!server.isClosed) runCatching {
                server.accept().use { c ->
                    c.soTimeout = 300
                    // The whole request first: closing with unread bytes would reset the connection.
                    runCatching { while (c.getInputStream().read() >= 0) Unit }
                    c.getOutputStream().apply { write(head + body); flush() }
                }
            }
        }
        I18n.init(compose.activity)
        I18n.set(compose.activity, "de")
    }

    @After fun stop() {
        I18n.set(compose.activity, "en")
        server.close()
    }

    @Test fun theRefusalIsShownInTheAppsLanguage() {
        val api = Api(Pairing("127.0.0.1", server.localPort, "token"))
        compose.setContent { ProviderSignInBox(api, ProviderUsage(id = "codex", kind = "codex", name = "Codex")) {} }
        compose.waitUntil(10_000) { compose.onAllNodesWithText("Anmelden kann sich nur die Person selbst.").fetchSemanticsNodes().isNotEmpty() }
        compose.onNodeWithText("The sign-in is the person’s own.").assertDoesNotExist()
        compose.onNodeWithText(I18n.dicts[Lang.DE]!!.getValue("Start sign-in")).assertExists()
    }
}
