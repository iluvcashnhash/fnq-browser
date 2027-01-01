package browser.fnq.engine

import android.content.Context
import android.net.Uri
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.Autocomplete
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSession.PromptDelegate
import org.mozilla.geckoview.GeckoSession.PromptDelegate.BasePrompt
import org.mozilla.geckoview.GeckoSession.PromptDelegate.PromptResponse

enum class May { PLACE, NETWORK, CAMERA, MICROPHONE, BOTH }
data class Choice(val id: String, val label: String, val selected: Boolean, val disabled: Boolean, val heading: Boolean)

/** Something that a person has to answer before the page goes on. [cancel] is the answer when the question goes away. */
sealed interface Ask {
    val cancel: () -> Unit

    data class Message(val text: String, override val cancel: () -> Unit) : Ask
    data class Question(val text: String, val kind: Kind, val yes: () -> Unit, val no: () -> Unit, override val cancel: () -> Unit) : Ask
    enum class Kind { SITE, LEAVE, SEND_AGAIN, POPUP, DOWNLOAD }
    data class Words(val text: String, val given: String, val done: (String) -> Unit, override val cancel: () -> Unit) : Ask
    data class SignIn(val site: String, val name: String?, val done: (String, String) -> Unit, override val cancel: () -> Unit) : Ask
    data class Choose(val text: String, val many: Boolean, val choices: List<Choice>, val done: (List<String>) -> Unit, override val cancel: () -> Unit) : Ask
    data class Date(val time: Boolean, val given: String, val done: (String) -> Unit, override val cancel: () -> Unit) : Ask
    data class Files(val types: List<String>, val many: Boolean, val done: (Context, List<Uri>) -> Unit, override val cancel: () -> Unit) : Ask
    data class Permission(val what: May, val site: String, val answer: (Boolean) -> Unit) : Ask { override val cancel = { answer(false) } }
    /** The phone itself has to be asked. */
    data class System(val permissions: List<String>, val answer: (Boolean) -> Unit) : Ask { override val cancel = { answer(false) } }
}

/** Turns the questions of a site into those that the screen can show. */
class Prompts(private val ask: (Ask) -> Unit) : PromptDelegate {
    /** Each question is answered once: the engine does not bear a second answer. Making an answer already completes the question, so it is made only here. */
    private fun <P : BasePrompt> asked(prompt: P, how: (P, (() -> PromptResponse) -> Unit) -> Ask): GeckoResult<PromptResponse> {
        val answer = GeckoResult<PromptResponse>()
        ask(how(prompt) { make -> if (!prompt.isComplete) answer.complete(make()) })
        return answer
    }

    override fun onAlertPrompt(session: GeckoSession, prompt: PromptDelegate.AlertPrompt) = asked(prompt) { p, say -> Ask.Message(p.message.orEmpty()) { say { p.dismiss() } } }
    override fun onButtonPrompt(session: GeckoSession, prompt: PromptDelegate.ButtonPrompt) = asked(prompt) { p, say ->
        Ask.Question(p.message.orEmpty(), Ask.Kind.SITE, { say { p.confirm(PromptDelegate.ButtonPrompt.Type.POSITIVE) } }, { say { p.confirm(PromptDelegate.ButtonPrompt.Type.NEGATIVE) } }) { say { p.dismiss() } }
    }
    override fun onBeforeUnloadPrompt(session: GeckoSession, prompt: PromptDelegate.BeforeUnloadPrompt) = asked(prompt) { p, say ->
        Ask.Question("", Ask.Kind.LEAVE, { say { p.confirm(AllowOrDeny.ALLOW) } }, { say { p.confirm(AllowOrDeny.DENY) } }) { say { p.confirm(AllowOrDeny.DENY) } }
    }
    override fun onRepostConfirmPrompt(session: GeckoSession, prompt: PromptDelegate.RepostConfirmPrompt) = asked(prompt) { p, say ->
        Ask.Question("", Ask.Kind.SEND_AGAIN, { say { p.confirm(AllowOrDeny.ALLOW) } }, { say { p.confirm(AllowOrDeny.DENY) } }) { say { p.confirm(AllowOrDeny.DENY) } }
    }
    override fun onPopupPrompt(session: GeckoSession, prompt: PromptDelegate.PopupPrompt) = asked(prompt) { p, say ->
        Ask.Question(p.targetUri.orEmpty(), Ask.Kind.POPUP, { say { p.confirm(AllowOrDeny.ALLOW) } }, { say { p.confirm(AllowOrDeny.DENY) } }) { say { p.confirm(AllowOrDeny.DENY) } }
    }
    override fun onTextPrompt(session: GeckoSession, prompt: PromptDelegate.TextPrompt) = asked(prompt) { p, say ->
        Ask.Words(p.message.orEmpty(), p.defaultValue.orEmpty(), { say { p.confirm(it) } }) { say { p.dismiss() } }
    }
    override fun onAuthPrompt(session: GeckoSession, prompt: PromptDelegate.AuthPrompt) = asked(prompt) { p, say ->
        Ask.SignIn(p.authOptions.uri.orEmpty(), p.authOptions.username, { name, word -> say { p.confirm(name, word) } }) { say { p.dismiss() } }
    }
    override fun onChoicePrompt(session: GeckoSession, prompt: PromptDelegate.ChoicePrompt) = asked(prompt) { p, say ->
        val many = p.type == PromptDelegate.ChoicePrompt.Type.MULTIPLE
        Ask.Choose(p.message ?: p.title.orEmpty(), many, p.choices.flatMap(::flat), { ids -> say { if (many) p.confirm(ids.toTypedArray()) else p.confirm(ids.first()) } }) { say { p.dismiss() } }
    }
    private fun flat(c: PromptDelegate.ChoicePrompt.Choice): List<Choice> {
        val inside = c.items ?: return if (c.separator) emptyList() else listOf(Choice(c.id, c.label, c.selected, c.disabled, false))
        return listOf(Choice(c.id, c.label, selected = false, disabled = true, heading = true)) + inside.flatMap(::flat).map { if (c.disabled) it.copy(disabled = true) else it }
    }
    override fun onDateTimePrompt(session: GeckoSession, prompt: PromptDelegate.DateTimePrompt) = when (prompt.type) {
        PromptDelegate.DateTimePrompt.Type.DATE, PromptDelegate.DateTimePrompt.Type.TIME -> asked(prompt) { p, say ->
            Ask.Date(p.type == PromptDelegate.DateTimePrompt.Type.TIME, p.defaultValue.orEmpty(), { say { p.confirm(it) } }) { say { p.dismiss() } }
        }
        // Rare ones are written as the site expects them: 2026-12, 2026-W52, 2026-12-27T21:30.
        else -> asked(prompt) { p, say -> Ask.Words(p.title.orEmpty(), p.defaultValue.orEmpty(), { say { p.confirm(it) } }) { say { p.dismiss() } } }
    }
    override fun onColorPrompt(session: GeckoSession, prompt: PromptDelegate.ColorPrompt) = asked(prompt) { p, say ->
        Ask.Words(p.title.orEmpty(), p.defaultValue.orEmpty(), { typed -> say { if (Regex("#[0-9a-fA-F]{6}").matches(typed)) p.confirm(typed) else p.dismiss() } }) { say { p.dismiss() } }
    }
    override fun onFilePrompt(session: GeckoSession, prompt: PromptDelegate.FilePrompt) = asked(prompt) { p, say ->
        val many = p.type == PromptDelegate.FilePrompt.Type.MULTIPLE
        Ask.Files(p.mimeTypes.orEmpty().filter { '/' in it }, many, { context, files -> say { if (many) p.confirm(context, files.toTypedArray()) else p.confirm(context, files.first()) } }) { say { p.dismiss() } }
    }
    // fnq keeps no passwords, cards or addresses in the first version, so it does not offer to.
    override fun onLoginSave(session: GeckoSession, request: PromptDelegate.AutocompleteRequest<Autocomplete.LoginSaveOption>): GeckoResult<PromptResponse> = GeckoResult.fromValue(request.dismiss())
    override fun onCreditCardSave(session: GeckoSession, request: PromptDelegate.AutocompleteRequest<Autocomplete.CreditCardSaveOption>): GeckoResult<PromptResponse> = GeckoResult.fromValue(request.dismiss())
    override fun onAddressSave(session: GeckoSession, request: PromptDelegate.AutocompleteRequest<Autocomplete.AddressSaveOption>): GeckoResult<PromptResponse> = GeckoResult.fromValue(request.dismiss())
}
