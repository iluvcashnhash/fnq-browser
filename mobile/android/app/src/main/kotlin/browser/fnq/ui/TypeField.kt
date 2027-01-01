package browser.fnq.ui

import android.view.inputmethod.EditorInfo
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** A real field for text in the form of the bar. In [secret] the keyboard is asked to remember nothing. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun TypeField(
    value: TextFieldValue, onValue: (TextFieldValue) -> Unit, hint: String, tag: String, modifier: Modifier = Modifier, icon: String? = null, lines: Int = 1, focus: Boolean = false, secret: Boolean = false, hidden: Boolean = false,
    action: ImeAction = ImeAction.Go, type: KeyboardType = KeyboardType.Text, onGo: () -> Unit = {}, end: @Composable () -> Unit = {},
) {
    val own = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (focus) own.requestFocus() }
    InterceptPlatformTextInput({ request, next ->
        next.startInputMethod(if (!secret) request else PlatformTextInputMethodRequest { info -> request.createInputConnection(info).also { info.imeOptions = info.imeOptions or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING } })
    }) {
        BasicTextField(
            value, onValue, modifier.fillMaxWidth().focusRequester(own).testTag(tag).semantics { contentDescription = hint },
            textStyle = TextStyle(color = Ink.text, fontSize = 16.sp), cursorBrush = SolidColor(Ink.accent), singleLine = lines == 1, maxLines = lines,
            visualTransformation = if (hidden) PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(imeAction = if (lines == 1) action else ImeAction.Default, keyboardType = type, autoCorrectEnabled = if (type == KeyboardType.Uri) false else null),
            keyboardActions = KeyboardActions(onAny = { onGo() }),
        ) { field ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = 50.dp).background(Ink.surface, RoundedCornerShape(18.dp)).border(1.dp, Ink.line, RoundedCornerShape(18.dp)).padding(start = 16.dp, end = 2.dp),
                Arrangement.spacedBy(10.dp), Alignment.CenterVertically,
            ) {
                icon?.let { Sign(it) }
                Box(Modifier.weight(1f).padding(vertical = 13.dp)) { if (value.text.isEmpty()) Words(hint, color = Ink.soft, size = 16f, lines = 1); field() }
                end()
            }
        }
    }
}
