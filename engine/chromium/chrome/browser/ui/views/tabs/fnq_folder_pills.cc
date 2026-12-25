#include "chrome/browser/ui/views/tabs/fnq_folder_pills.h"

#include <algorithm>
#include <utility>

#include "base/functional/bind.h"
#include "base/location.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/single_thread_task_runner.h"
#include "base/time/time.h"
#include "cc/paint/paint_flags.h"
#include "chrome/browser/ui/browser_commands.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/color/chrome_color_id.h"
#include "chrome/browser/ui/tabs/tab_group_model.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/tabs/tab_slot_controller.h"
#include "components/tabs/public/tab_group.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/base/mojom/menu_source_type.mojom-shared.h"
#include "ui/color/color_provider.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/font_list.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/rect_f.h"
#include "ui/gfx/geometry/size.h"
#include "ui/gfx/text_constants.h"
#include "ui/gfx/text_elider.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/controls/menu/menu_runner.h"
#include "ui/views/widget/widget.h"

namespace {

constexpr int kPillHeight = 26;
constexpr int kGap = 4;
// Keeps the last pill off the edge of the window.
constexpr int kEnd = 8;
constexpr int kDotSize = 8;
constexpr int kDotRadius = 3;
constexpr int kDotLeft = 10;
constexpr int kNameLeft = kDotLeft + kDotSize + 7;
constexpr int kCountWidth = 22;
constexpr int kCrossSize = 16;
// The longest names that are tried, one after another, until all pills fit.
constexpr int kNameWidths[] = {130, 100, 76, 56, 0};

SkColor TextColor(const views::View& view) {
  const bool active =
      view.GetWidget() && view.GetWidget()->ShouldPaintAsActive();
  return view.GetColorProvider()->GetColor(
      active ? kColorTabForegroundInactiveFrameActive
             : kColorTabForegroundInactiveFrameInactive);
}

}  // namespace

FolderCloseButton::FolderCloseButton(PressedCallback callback)
    : views::Button(std::move(callback)) {
  SetFocusBehavior(FocusBehavior::ACCESSIBLE_ONLY);
}

FolderCloseButton::~FolderCloseButton() = default;

void FolderCloseButton::SetInk(SkColor ink) {
  ink_ = ink;
  SchedulePaint();
}

void FolderCloseButton::StateChanged(ButtonState old_state) {
  views::Button::StateChanged(old_state);
  SchedulePaint();
}

void FolderCloseButton::PaintButtonContents(gfx::Canvas* canvas) {
  const gfx::PointF center = gfx::RectF(GetLocalBounds()).CenterPoint();
  cc::PaintFlags flags;
  flags.setAntiAlias(true);
  if (GetState() == STATE_HOVERED || GetState() == STATE_PRESSED) {
    flags.setColor(SkColorSetA(ink_, GetState() == STATE_PRESSED ? 90 : 51));
    canvas->DrawCircle(center, width() / 2.0f, flags);
  }
  flags.setColor(ink_);
  flags.setStyle(cc::PaintFlags::kStroke_Style);
  flags.setStrokeCap(cc::PaintFlags::kRound_Cap);
  flags.setStrokeWidth(1.5f);
  constexpr float kArm = 3.25f;
  canvas->DrawLine(gfx::PointF(center.x() - kArm, center.y() - kArm),
                   gfx::PointF(center.x() + kArm, center.y() + kArm), flags);
  canvas->DrawLine(gfx::PointF(center.x() - kArm, center.y() + kArm),
                   gfx::PointF(center.x() + kArm, center.y() - kArm), flags);
}

BEGIN_METADATA(FolderCloseButton)
END_METADATA

// One folder, or the folders that have no room.
class FolderPill : public views::Button {
  METADATA_HEADER(FolderPill, views::Button)

 public:
  using Folder = std::optional<tab_groups::TabGroupId>;

  // `close` is empty when there is no cross.
  FolderPill(Folder folder,
             PressedCallback show,
             base::RepeatingClosure close)
      : views::Button(std::move(show)), folder_(std::move(folder)) {
    if (!close.is_null()) {
      cross_ = AddChildView(
          std::make_unique<FolderCloseButton>(std::move(close)));
      cross_->SetVisible(false);
      // The mouse is still over the pill while it is over the cross.
      SetNotifyEnterExitOnChild(true);
    }
  }
  FolderPill(const FolderPill&) = delete;
  FolderPill& operator=(const FolderPill&) = delete;
  ~FolderPill() override = default;

  const Folder& folder() const { return folder_; }

  void Update(const std::u16string& name,
              int count,
              std::optional<SkColor> color) {
    name_ = name;
    count_ = count > 99 ? std::u16string(u"99+") : base::NumberToString16(count);
    color_ = color;
    SetTooltipText(name_);
    GetViewAccessibility().SetName(
        base::StrCat({name_, u", ", base::NumberToString16(count)}));
    if (cross_) {
      const std::u16string close = base::StrCat(
          {chrome::FnqText(u"Закрыть папку ", u"Close folder "), name_});
      cross_->SetTooltipText(close);
      cross_->GetViewAccessibility().SetName(close);
    }
    SchedulePaint();
  }

  void SetNameWidth(int width) {
    if (name_width_ != width) {
      name_width_ = width;
      SchedulePaint();
    }
  }

  int GetWidthForName(int name_width) const {
    if (name_width == 0) {
      return kNameLeft - 3 + kCountWidth;
    }
    return kNameLeft +
           std::min(name_width, gfx::Canvas::GetStringWidth(name_, font_)) + 4 +
           kCountWidth;
  }

  // views::Button:
  void Layout(PassKey) override {
    LayoutSuperclass<views::Button>(this);
    if (cross_) {
      cross_->SetBounds(width() - kCountWidth + (kCountWidth - kCrossSize) / 2 - 2,
                        (height() - kCrossSize) / 2, kCrossSize, kCrossSize);
    }
  }

  void StateChanged(ButtonState old_state) override {
    views::Button::StateChanged(old_state);
    UpdateCross();
  }

  void OnMouseEntered(const ui::MouseEvent& event) override {
    views::Button::OnMouseEntered(event);
    UpdateCross();
  }

  void OnMouseExited(const ui::MouseEvent& event) override {
    views::Button::OnMouseExited(event);
    UpdateCross();
  }

  void PaintButtonContents(gfx::Canvas* canvas) override {
    const SkColor text = TextColor(*this);
    const SkColor color = color_.value_or(SkColorSetA(text, 128));
    const bool hovered = IsMouseHovered();
    cc::PaintFlags flags;
    flags.setAntiAlias(true);
    if (hovered || HasFocus()) {
      flags.setColor(SkColorSetA(color, 56));
      canvas->DrawRoundRect(gfx::RectF(GetLocalBounds()), height() / 2.0f,
                            flags);
    }
    flags.setColor(color);
    canvas->DrawRoundRect(
        gfx::RectF(kDotLeft, (height() - kDotSize) / 2.0f, kDotSize, kDotSize),
        kDotRadius, flags);
    if (name_width_ > 0) {
      const int room =
          std::min(name_width_, width() - kNameLeft - kCountWidth - 2);
      if (room > 0) {
        canvas->DrawStringRectWithFlags(
            gfx::ElideText(name_, font_, room, gfx::ELIDE_TAIL), font_, text,
            gfx::Rect(kNameLeft, 0, room + 2, height()),
            gfx::Canvas::TEXT_ALIGN_LEFT);
      }
    }
    if (!hovered || !cross_) {
      canvas->DrawStringRectWithFlags(
          count_, font_, SkColorSetA(text, 166),
          gfx::Rect(width() - kCountWidth - 2, 0, kCountWidth, height()),
          gfx::Canvas::TEXT_ALIGN_CENTER);
    }
  }

 private:
  void UpdateCross() {
    if (cross_ && GetColorProvider()) {
      cross_->SetInk(TextColor(*this));
      cross_->SetVisible(IsMouseHovered());
    }
    SchedulePaint();
  }

  const Folder folder_;
  const gfx::FontList font_;
  std::u16string name_;
  std::u16string count_;
  std::optional<SkColor> color_;
  int name_width_ = kNameWidths[0];
  raw_ptr<FolderCloseButton> cross_ = nullptr;
};

BEGIN_METADATA(FolderPill)
END_METADATA

FolderPills::FolderPills(BrowserWindowInterface* browser,
                         TabSlotController* strip)
    : browser_(browser), strip_(strip), model_(browser->GetTabStripModel()) {
  animator_.SetAnimationDuration(base::Milliseconds(240));
  more_ = AddChildView(std::make_unique<FolderPill>(
      std::nullopt,
      base::BindRepeating(&FolderPills::ShowMenu, base::Unretained(this)),
      base::RepeatingClosure()));
  more_->SetVisible(false);
  model_->AddObserver(this);
}

FolderPills::~FolderPills() {
  if (model_) {
    model_->RemoveObserver(this);
  }
}

void FolderPills::SetMaxWidth(int width) {
  if (max_width_ != width) {
    max_width_ = width;
    Fit();
  }
}

gfx::Size FolderPills::GetMinimumSize() const {
  return gfx::Size(wanted_width_, 0);
}

gfx::Size FolderPills::CalculatePreferredSize(
    const views::SizeBounds& available_size) const {
  return gfx::Size(wanted_width_, wanted_width_ ? kPillHeight : 0);
}

void FolderPills::Layout(PassKey) {
  // The pills hold on to the end of the window, so a change of the width must
  // not move them.
  const int shift = width() - last_width_;
  last_width_ = width();
  const int top = (height() - kPillHeight) / 2;
  const bool animate = GetWidget() && GetWidget()->IsVisible();

  std::vector<FolderPill*> shown;
  for (FolderPill* pill : pills_) {
    if (pill->GetVisible()) {
      shown.push_back(pill);
    }
  }
  if (more_->GetVisible()) {
    shown.push_back(more_);
  }
  int x = width() - kEnd;
  for (auto it = shown.rbegin(); it != shown.rend(); ++it) {
    FolderPill* const pill = *it;
    const int pill_width = pill->GetPreferredSize().width();
    x -= pill_width;
    const gfx::Rect target(x, top, pill_width, kPillHeight);
    x -= kGap;
    if (!animate) {
      animator_.StopAnimatingView(pill);
      pill->SetBoundsRect(target);
      continue;
    }
    if (shift && !pill->bounds().IsEmpty()) {
      animator_.StopAnimatingView(pill);
      pill->SetX(pill->x() + shift);
    }
    if (pill->bounds().IsEmpty()) {
      // A new pill grows out of its place.
      pill->SetBoundsRect(
          gfx::Rect(target.right() - kPillHeight, top, kPillHeight,
                    kPillHeight));
    }
    if (animator_.GetTargetBounds(pill) != target) {
      animator_.AnimateViewTo(pill, target);
    }
  }
}

void FolderPills::AddedToWidget() {
  RefreshSoon();
}

void FolderPills::OnThemeChanged() {
  views::View::OnThemeChanged();
  RefreshSoon();
}

void FolderPills::OnTabStripModelChanged(
    TabStripModel* tab_strip_model,
    const TabStripModelChange& change,
    const TabStripSelectionChange& selection) {
  RefreshSoon();
}

void FolderPills::OnTabPinnedStateChanged(tabs::TabInterface* tab, int index) {
  RefreshSoon();
}

void FolderPills::TabGroupedStateChanged(
    TabStripModel* tab_strip_model,
    std::optional<tab_groups::TabGroupId> old_group,
    std::optional<tab_groups::TabGroupId> new_group,
    tabs::TabInterface* tab,
    int index) {
  RefreshSoon();
}

void FolderPills::OnTabGroupChanged(const TabGroupChange& change) {
  RefreshSoon();
}

void FolderPills::OnTabStripModelDestroyed(TabStripModel* tab_strip_model) {
  model_->RemoveObserver(this);
  model_ = nullptr;
}

void FolderPills::ExecuteCommand(int command_id, int event_flags) {
  if (command_id >= 0 && command_id < static_cast<int>(hidden_.size())) {
    // A copy, because going there makes the list anew.
    const Folder folder = hidden_[command_id];
    chrome::ShowFolder(browser_, folder);
  }
}

void FolderPills::RefreshSoon() {
  if (refresh_pending_) {
    return;
  }
  refresh_pending_ = true;
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE,
      base::BindOnce(&FolderPills::Refresh, weak_factory_.GetWeakPtr()));
}

void FolderPills::Refresh() {
  refresh_pending_ = false;
  if (!model_ || model_->empty() || model_->closing_all() || !GetWidget() ||
      !GetColorProvider()) {
    return;
  }

  std::vector<Folder> folders;
  if (model_->ShowsOneFolder()) {
    folders = chrome::GetFolders(model_);
    std::erase(folders, model_->GetShownFolder());
  }

  std::vector<raw_ptr<FolderPill>> pills;
  for (const Folder& folder : folders) {
    const auto known =
        std::ranges::find_if(pills_, [&folder](const raw_ptr<FolderPill>& pill) {
          return pill && pill->folder() == folder;
        });
    FolderPill* pill = nullptr;
    if (known != pills_.end()) {
      pill = *known;
      *known = nullptr;
    } else {
      pill = AddChildView(std::make_unique<FolderPill>(
          folder,
          base::BindRepeating(&chrome::ShowFolder, browser_.get(), folder),
          folder.has_value()
              ? base::BindRepeating(&chrome::CloseFolder, browser_.get(),
                                    *folder)
              : base::RepeatingClosure()));
    }
    std::optional<SkColor> color;
    if (folder.has_value()) {
      color = strip_->GetPaintedGroupColor(
          model_->group_model()->GetTabGroup(*folder)->visual_data()->color());
    }
    pill->Update(chrome::GetFolderName(model_, folder),
                 chrome::CountTabsInFolder(model_, folder), color);
    pills.push_back(pill);
  }
  for (raw_ptr<FolderPill>& gone : pills_) {
    if (gone) {
      FolderPill* const pill = std::exchange(gone, nullptr);
      animator_.StopAnimatingView(pill);
      RemoveChildViewT(pill);
    }
  }
  pills_ = std::move(pills);
  Fit();
  InvalidateLayout();
}

void FolderPills::Fit() {
  const int room = max_width_ - kEnd;
  int total = 0;
  int name_width = 0;
  for (int candidate : kNameWidths) {
    name_width = candidate;
    total = 0;
    for (const FolderPill* pill : pills_) {
      total += pill->GetWidthForName(candidate) + kGap;
    }
    if (total <= room) {
      break;
    }
  }

  hidden_.clear();
  size_t fit = pills_.size();
  if (total > room) {
    const int one = more_->GetWidthForName(0) + kGap;
    fit = std::max(0, room / one - 1);
    fit = std::min(fit, pills_.size());
  }
  int wanted = 0;
  for (size_t i = 0; i < pills_.size(); ++i) {
    FolderPill* const pill = pills_[i];
    pill->SetVisible(i < fit);
    pill->SetNameWidth(name_width);
    pill->SetPreferredSize(
        gfx::Size(pill->GetWidthForName(name_width), kPillHeight));
    if (i < fit) {
      wanted += pill->GetWidthForName(name_width) + kGap;
    } else {
      hidden_.push_back(pill->folder());
    }
  }
  more_->SetVisible(!hidden_.empty());
  if (!hidden_.empty()) {
    more_->Update(chrome::FnqText(u"Ещё папки", u"More folders"),
                  static_cast<int>(hidden_.size()), std::nullopt);
    more_->SetNameWidth(0);
    more_->SetPreferredSize(gfx::Size(more_->GetWidthForName(0), kPillHeight));
    wanted += more_->GetWidthForName(0) + kGap;
  }
  if (wanted > 0) {
    wanted += kEnd;
  }
  if (wanted_width_ != wanted) {
    wanted_width_ = wanted;
    PreferredSizeChanged();
  }
}

void FolderPills::ShowMenu() {
  if (!model_ || hidden_.empty()) {
    return;
  }
  menu_model_ = std::make_unique<ui::SimpleMenuModel>(this);
  for (size_t i = 0; i < hidden_.size(); ++i) {
    menu_model_->AddItem(static_cast<int>(i),
                         chrome::GetFolderName(model_, hidden_[i]));
  }
  menu_runner_ = std::make_unique<views::MenuRunner>(
      menu_model_.get(), views::MenuRunner::HAS_MNEMONICS);
  menu_runner_->RunMenuAt(GetWidget(), nullptr, more_->GetBoundsInScreen(),
                          views::MenuAnchorPosition::kTopRight,
                          ui::mojom::MenuSourceType::kMouse);
}

BEGIN_METADATA(FolderPills)
END_METADATA
