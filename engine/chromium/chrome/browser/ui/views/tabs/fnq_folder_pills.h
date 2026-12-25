// The folders that are not on the tab strip, as pills at its end. A folder is a
// tab group, and the tabs without a group count as one more folder.

#ifndef CHROME_BROWSER_UI_VIEWS_TABS_FNQ_FOLDER_PILLS_H_
#define CHROME_BROWSER_UI_VIEWS_TABS_FNQ_FOLDER_PILLS_H_

#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "chrome/browser/ui/tabs/tab_strip_model_observer.h"
#include "components/tab_groups/tab_group_id.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/menus/simple_menu_model.h"
#include "ui/views/animation/bounds_animator.h"
#include "ui/views/controls/button/button.h"
#include "ui/views/view.h"

class BrowserWindowInterface;
class FolderPill;
class TabSlotController;
class TabStripModel;

namespace gfx {
class Canvas;
}

namespace views {
class MenuRunner;
}

// A cross that closes a folder.
class FolderCloseButton : public views::Button {
  METADATA_HEADER(FolderCloseButton, views::Button)

 public:
  explicit FolderCloseButton(PressedCallback callback);
  FolderCloseButton(const FolderCloseButton&) = delete;
  FolderCloseButton& operator=(const FolderCloseButton&) = delete;
  ~FolderCloseButton() override;

  void SetInk(SkColor ink);

  // views::Button:
  void StateChanged(ButtonState old_state) override;
  void PaintButtonContents(gfx::Canvas* canvas) override;

 private:
  SkColor ink_ = SK_ColorWHITE;
};

class FolderPills : public views::View,
                    public TabStripModelObserver,
                    public ui::SimpleMenuModel::Delegate {
  METADATA_HEADER(FolderPills, views::View)

 public:
  FolderPills(BrowserWindowInterface* browser, TabSlotController* strip);
  FolderPills(const FolderPills&) = delete;
  FolderPills& operator=(const FolderPills&) = delete;
  ~FolderPills() override;

  // The pills get shorter, and then fewer, to stay within this width.
  void SetMaxWidth(int width);

  // views::View:
  gfx::Size GetMinimumSize() const override;
  gfx::Size CalculatePreferredSize(
      const views::SizeBounds& available_size) const override;
  void Layout(PassKey) override;
  void AddedToWidget() override;
  void OnThemeChanged() override;

  // TabStripModelObserver:
  void OnTabStripModelChanged(
      TabStripModel* tab_strip_model,
      const TabStripModelChange& change,
      const TabStripSelectionChange& selection) override;
  void OnTabPinnedStateChanged(tabs::TabInterface* tab, int index) override;
  void TabGroupedStateChanged(TabStripModel* tab_strip_model,
                              std::optional<tab_groups::TabGroupId> old_group,
                              std::optional<tab_groups::TabGroupId> new_group,
                              tabs::TabInterface* tab,
                              int index) override;
  void OnTabGroupChanged(const TabGroupChange& change) override;
  void OnTabStripModelDestroyed(TabStripModel* tab_strip_model) override;

  // ui::SimpleMenuModel::Delegate:
  void ExecuteCommand(int command_id, int event_flags) override;

 private:
  using Folder = std::optional<tab_groups::TabGroupId>;

  // Many changes of the model come at once, so the pills follow after them.
  void RefreshSoon();
  void Refresh();
  // Chooses how long the names are and how many pills there are.
  void Fit();
  void ShowMenu();

  const raw_ptr<BrowserWindowInterface> browser_;
  const raw_ptr<TabSlotController> strip_;
  raw_ptr<TabStripModel> model_;

  std::vector<raw_ptr<FolderPill>> pills_;
  // Stands for the folders that have no room.
  raw_ptr<FolderPill> more_ = nullptr;
  std::vector<Folder> hidden_;

  int max_width_ = 0;
  int wanted_width_ = 0;
  int last_width_ = 0;
  bool refresh_pending_ = false;

  std::unique_ptr<ui::SimpleMenuModel> menu_model_;
  std::unique_ptr<views::MenuRunner> menu_runner_;

  // The last, so that it stops before the pills go.
  views::BoundsAnimator animator_{this};
  base::WeakPtrFactory<FolderPills> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_TABS_FNQ_FOLDER_PILLS_H_
