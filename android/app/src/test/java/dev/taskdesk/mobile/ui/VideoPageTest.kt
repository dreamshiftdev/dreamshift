package dev.taskdesk.mobile.ui

import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.widget.VideoView
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.taskdesk.mobile.Pairing
import dev.taskdesk.mobile.api.Api
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog
import org.robolectric.util.ReflectionHelpers

/** A video plays from the Dreamshift while it loads: it once waited for the whole download, and a failed one showed only its name. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class VideoPageTest {
    @get:Rule val compose = createComposeRule()
    @get:Rule val cache = TemporaryFolder()

    private fun find(v: View?): VideoView? = when (v) {
        is VideoView -> v
        is ViewGroup -> (0 until v.childCount).firstNotNullOfOrNull { find(v.getChildAt(it)) }
        else -> null
    }

    private fun video(): VideoView? = compose.runOnIdle { find(ShadowDialog.getLatestDialog()?.window?.decorView) }

    @Test
    fun playsWhileItLoadsAndCanBeTriedAgain() {
        compose.setContent {
            CompositionLocalProvider(LocalMedia provides MediaLoader(Api(Pairing.demo), cache.root)) { MediaList(listOf("/tmp/walk.mp4")) }
        }
        compose.onNodeWithText("walk.mp4").performClick()

        val first = video()
        assertNotNull("the player is there before anything is downloaded", first)
        assertEquals("/tmp/walk.mp4", ReflectionHelpers.getField<Uri>(first, "mUri").getQueryParameter("path"))
        assertEquals("Bearer ${Pairing.demo.token}", ReflectionHelpers.getField<Map<String, String>>(first, "mHeaders")["Authorization"])
        compose.onNodeWithContentDescription("Loading…").assertExists()

        compose.runOnIdle { shadowOf(first).onErrorListener.onError(null, 1, 0) }
        assertNull(video())
        compose.onNodeWithText("Try again").performClick()
        val second = video()
        assertNotNull(second)
        assertNotSame(first, second)

        compose.runOnIdle { shadowOf(second).onPreparedListener.onPrepared(null) }
        compose.onNodeWithContentDescription("Loading…").assertDoesNotExist()
    }
}
