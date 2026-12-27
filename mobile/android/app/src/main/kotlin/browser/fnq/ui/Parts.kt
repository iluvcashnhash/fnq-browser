package browser.fnq.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import browser.fnq.Browser
import browser.fnq.Place
import browser.fnq.R
import browser.fnq.logic.Folder

@Composable
fun Words(text: String, modifier: Modifier = Modifier, size: Float = 15f, color: Color = Ink.text, weight: FontWeight = FontWeight.Normal, lines: Int = Int.MAX_VALUE, align: TextAlign? = null) =
    Text(text, modifier, color = color, fontSize = size.sp, fontWeight = weight, maxLines = lines, overflow = TextOverflow.Ellipsis, textAlign = align, lineHeight = (size * 1.4f).sp)

/** One of the keys under the thumb, at least 48 high for every finger. */
@Composable
fun Key(name: String, enabled: Boolean = true, onHold: (() -> Unit)? = null, onClick: () -> Unit, content: @Composable () -> Unit) {
    @OptIn(ExperimentalFoundationApi::class)
    Box(
        Modifier.size(56.dp, 48.dp).clip(RoundedCornerShape(14.dp)).semantics { contentDescription = name }
            .combinedClickable(enabled = enabled, role = Role.Button, onLongClick = onHold, onClick = onClick),
        Alignment.Center,
    ) { content() }
}

@Composable
fun Count(number: Int, color: Color) = Box(
    Modifier.heightIn(min = 23.dp).widthIn(min = 23.dp).border(1.75.dp, color, RoundedCornerShape(7.dp)).padding(horizontal = 5.dp), Alignment.Center,
) { Words(if (number > 99) "99+" else "$number", size = 12f, color = color, weight = FontWeight.Bold) }

/** The five keys, the same on every screen but the overview of tabs. */
@Composable
fun Keys(browser: Browser, onMore: () -> Unit) {
    val space = browser.tabs.space
    val onBoard = browser.place is Place.OnBoard
    val canGoBack = browser.places.size > 1
    KeyRow {
        Key(stringResource(R.string.back), enabled = canGoBack, onClick = { browser.back() }) { Sign("left", tint = if (canGoBack) Ink.text else Ink.line) }
        Key(stringResource(R.string.board), onClick = { if (!onBoard) browser.go(Place.OnBoard(space.folder)) }) { Sign("board", tint = if (onBoard) Ink.text else Ink.soft) }
        Key(stringResource(R.string.home), onClick = { browser.go(Place.Home) }) { Sign("fnq", size = 30.dp, tint = Color.White) }
        val number = browser.tabs.inSpace(space).size
        Key(pluralStringResource(R.plurals.tabs_count, number, number), onClick = browser::showTabs) { Count(number, Ink.soft) }
        Key(stringResource(R.string.more), onClick = onMore) { Sign("more") }
    }
}
@Composable
fun KeyRow(content: @Composable RowScope.() -> Unit) = Row(Modifier.fillMaxWidth().padding(top = 4.dp), Arrangement.SpaceBetween, Alignment.CenterVertically, content)

/** What lies at the bottom. A swipe to the side leads to the next folder, as between the desktops of a Mac. */
@Composable
fun Bar(browser: Browser, solid: Boolean, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val far = with(LocalDensity.current) { 56.dp.toPx() }
    val now by rememberUpdatedState(browser)
    Column(
        modifier.fillMaxWidth()
            .then(if (solid) Modifier.background(Ink.ground).drawBehind { drawLine(Ink.line, androidx.compose.ui.geometry.Offset.Zero, androidx.compose.ui.geometry.Offset(size.width, 0f), 1.dp.toPx()) } else Modifier.background(Brush.verticalGradient(0f to Color.Transparent, .26f to Ink.ground)))
            .pointerInput(Unit) {
                var way = 0f
                detectHorizontalDragGestures(onDragStart = { way = 0f }, onDragEnd = { if (way < -far) now.beside(1) else if (way > far) now.beside(-1) }) { change, by -> way += by; change.consume() }
            }
            .padding(start = 12.dp, end = 12.dp, top = 8.dp).navigationBarsPadding().imePadding().padding(bottom = 4.dp),
        content = content,
    )
}

/** The field at the bottom. It is a button that leads to the real field, so that a page never moves under it. */
@Composable
fun FieldButton(text: String, modifier: Modifier = Modifier, icon: String? = null, strong: Boolean = false, dot: Color? = null, label: String = text, onClick: () -> Unit, end: @Composable RowScope.() -> Unit = {}) = Row(
    modifier.fillMaxWidth().heightIn(min = 50.dp).clip(RoundedCornerShape(18.dp)).background(Ink.surface).border(1.dp, Ink.line, RoundedCornerShape(18.dp)),
    verticalAlignment = Alignment.CenterVertically,
) {
    Row(Modifier.weight(1f).heightIn(min = 50.dp).clickable(role = Role.Button, onClickLabel = null, onClick = onClick).semantics(mergeDescendants = true) { contentDescription = label }.padding(start = 16.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
        icon?.let { Sign(it) }
        dot?.let { Box(Modifier.size(9.dp).background(it, RoundedCornerShape(3.dp))) }
        Words(text, color = if (strong) Ink.text else Ink.soft, weight = if (strong) FontWeight.Medium else FontWeight.Normal, lines = 1)
    }
    end()
    Spacer(Modifier.size(4.dp))
}

/** The face of a folder: its emoji or sign, or the first letter of its name. */
@Composable
fun Face(folder: Folder?, name: String, size: Dp, corner: Dp, part: Float = .24f, modifier: Modifier = Modifier) = Box(
    modifier.size(size).background(Ink.mix(folder.tint, part), RoundedCornerShape(corner)), Alignment.Center,
) {
    val avatar = folder?.look?.avatar
    val sign = avatar?.name?.takeIf { avatar.kind == "sign" }
    // The face keeps its size, so its letter does not grow with the letters of the system.
    val letter = with(LocalDensity.current) { (size * .5f).toSp() }
    when {
        folder == null -> Sign("window", size = size * .55f, tint = Ink.text)
        sign != null -> Sign(sign, size = size * .56f, tint = folder.tint, ofFolder = true)
        else -> Text(avatar?.text ?: name.take(1).uppercase(), color = folder.tint, fontSize = letter, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

/** A line of a list. [mark] stands at the left, and [end] at the right. */
@Composable
fun Line(
    title: String, modifier: Modifier = Modifier, note: String? = null, soft: Boolean = false, dot: Color? = null, danger: Boolean = false, onHold: (() -> Unit)? = null, onClick: (() -> Unit)?,
    mark: (@Composable () -> Unit)? = null, end: @Composable RowScope.() -> Unit = {},
) = Row(modifier.fillMaxWidth().heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
    @OptIn(ExperimentalFoundationApi::class)
    Row(
        Modifier.weight(1f).heightIn(min = 52.dp).then(if (onClick == null) Modifier else Modifier.combinedClickable(role = Role.Button, onLongClick = onHold, onClick = onClick)).padding(vertical = 6.dp),
        Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
    ) {
        mark?.let { Box(Modifier.size(30.dp), Alignment.Center) { it() } }
        dot?.let { Box(Modifier.size(7.dp).background(it, RoundedCornerShape(50))) }
        Column(Modifier.weight(1f)) {
            Words(title, color = if (danger) Ink.danger else if (soft) Ink.soft else Ink.text, weight = FontWeight.Medium, lines = 1)
            note?.let { Words(it, size = 13f, color = Ink.soft, lines = 1) }
        }
    }
    end()
}
@Composable
fun Letter(text: String) = Box(Modifier.size(30.dp).background(Ink.raised, RoundedCornerShape(9.dp)), Alignment.Center) { Words(text, size = 14f, weight = FontWeight.Bold) }
@Composable
fun IconBox(icon: String) = Box(Modifier.size(30.dp).background(Ink.raised, RoundedCornerShape(9.dp)), Alignment.Center) { Sign(icon, size = 19.dp) }

@Composable
fun Heading(text: String, modifier: Modifier = Modifier, end: @Composable () -> Unit = {}) = Row(modifier.fillMaxWidth().padding(top = 16.dp, bottom = 4.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
    Words(text, Modifier.weight(1f).semantics { heading() }, size = 13.5f, color = Ink.soft, weight = FontWeight.SemiBold)
    end()
}
@Composable
fun BigTitle(text: String, modifier: Modifier = Modifier) = Words(text, modifier.semantics { heading() }, size = 24f, weight = FontWeight.SemiBold)

@Composable
fun Wide(text: String, modifier: Modifier = Modifier, onClick: () -> Unit) = OutlinedButton(
    onClick, modifier.fillMaxWidth().heightIn(min = 52.dp), shape = RoundedCornerShape(17.dp), border = BorderStroke(1.dp, Ink.line), colors = ButtonDefaults.outlinedButtonColors(contentColor = Ink.text),
) { Text(text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center) }

/** A sheet from below, for choices that do not need a screen of their own. */
@OptIn(ExperimentalMaterial3Api::class, androidx.compose.ui.ExperimentalComposeUiApi::class)
@Composable
fun Sheet(onClose: () -> Unit, scrolls: Boolean = true, content: @Composable ColumnScope.() -> Unit) = ModalBottomSheet(
    onDismissRequest = onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = Ink.surface, contentColor = Ink.text, modifier = Modifier.semantics { testTagsAsResourceId = true }.testTag("sheet"),
) { Column(Modifier.fillMaxWidth().then(if (scrolls) Modifier.verticalScroll(rememberScrollState()) else Modifier).padding(horizontal = 20.dp).padding(bottom = 20.dp), content = content) }
