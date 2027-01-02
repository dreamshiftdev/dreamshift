package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ApiException
import dev.taskdesk.mobile.api.Issue
import dev.taskdesk.mobile.api.IssueList
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class StoreIssuesTest {
    @Test fun lateReadsCannotReopenAnIssueOrHideTheTab() = runBlocking {
        val store = Store(RuntimeEnvironment.getApplication())
        store.tab.value = Store.Tab.ISSUES
        val done = IssueList(issues = listOf(Issue(id = "a", status = "done"), Issue(id = "b", status = "done")))
        val first = CompletableDeferred<IssueList>()
        val failed = CompletableDeferred<IssueList>()
        val poll = launch(start = CoroutineStart.UNDISPATCHED) { store.readIssues { first.await() } }
        val stale = launch(start = CoroutineStart.UNDISPATCHED) { store.readIssues { failed.await() } }
        store.readIssues { done }
        first.complete(done.copy(issues = listOf(done.issues[0], Issue(id = "b", status = "todo"))))
        poll.join()
        assertEquals(done, store.issues.value)
        failed.completeExceptionally(ApiException(403, ""))
        stale.join()
        assertEquals(done, store.issues.value)
        assertEquals(Store.Tab.ISSUES, store.tab.value)

        store.readIssues { throw ApiException(403, "") }
        assertNull(store.issues.value)
        assertEquals(Store.Tab.TASKS, store.tab.value)
    }
}
