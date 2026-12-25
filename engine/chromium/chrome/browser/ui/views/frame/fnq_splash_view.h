// The start screen: six rays come together into the star of fnq, the star flies
// to its place on the tab strip, and the window opens out of it.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_FNQ_SPLASH_VIEW_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_FNQ_SPLASH_VIEW_H_

#include <memory>
#include <optional>

#include "base/functional/callback.h"
#include "base/time/time.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/gfx/animation/linear_animation.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/views/animation/animation_delegate_views.h"
#include "ui/views/view.h"

namespace gfx {
class Canvas;
}

namespace views {
class EventMonitor;
}

class FnqSplashView : public views::View,
                      public views::AnimationDelegateViews {
  METADATA_HEADER(FnqSplashView, views::View)

 public:
  // `done` runs once, not from within a call of this view.
  explicit FnqSplashView(base::OnceClosure done);
  FnqSplashView(const FnqSplashView&) = delete;
  FnqSplashView& operator=(const FnqSplashView&) = delete;
  ~FnqSplashView() override;

  // Call when the window is on the screen.
  void Start();

  // views::View:
  void OnPaint(gfx::Canvas* canvas) override;
  void RemovedFromWidget() override;

  // views::AnimationDelegateViews:
  void AnimationProgressed(const gfx::Animation* animation) override;
  void AnimationEnded(const gfx::Animation* animation) override;

 private:
  class Watcher;
  struct Look;

  void Finish();
  // The place of the star on the strip, or nothing if there is no strip.
  std::optional<gfx::PointF> GetHome();
  void PaintSky(gfx::Canvas* canvas, const Look& look);
  void PaintAssembly(gfx::Canvas* canvas, float seconds);
  void PaintLanding(gfx::Canvas* canvas, float part);

  base::OnceClosure done_;
  // Less motion: the star only shows and fades.
  const bool still_;
  // Where the sky is turned to, in radians.
  const double sidereal_time_;
  float seconds_ = 0;
  base::TimeTicks last_step_;
  // A click or a key ends the film. The observer outlives the monitor.
  std::unique_ptr<Watcher> watcher_;
  std::unique_ptr<views::EventMonitor> monitor_;
  gfx::LinearAnimation animation_;
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_FNQ_SPLASH_VIEW_H_
