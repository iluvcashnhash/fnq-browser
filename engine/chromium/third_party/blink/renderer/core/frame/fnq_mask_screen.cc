// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#include "third_party/blink/renderer/core/frame/fnq_mask_screen.h"

#include <algorithm>

#include "components/fnq_mask/mask.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/page/chrome_client.h"
#include "ui/display/screen_info.h"
#include "ui/gfx/geometry/insets.h"
#include "ui/gfx/geometry/size.h"

namespace blink {

std::optional<gfx::Rect> FnqMaskScreen(LocalFrame& frame, bool available) {
  const fnq_mask::Mask* mask = fnq_mask::Current();
  if (!mask) {
    return std::nullopt;
  }
  ChromeClient& client = frame.GetChromeClient();
  const gfx::Size window = client.RootWindowRect(frame).size();
  // Only a window over the whole screen covers the bars.
  const int bar =
      window == client.GetScreenInfo(frame).rect.size() ? 0 : mask->taskbar;
  gfx::Rect screen(std::max(mask->screen_width, window.width()),
                   std::max(mask->screen_height, window.height() + bar));
  if (available) {
    // Windows has its bar below, the others above.
    screen.Inset(mask->os == fnq_mask::Os::kWindows
                     ? gfx::Insets::TLBR(0, 0, mask->taskbar, 0)
                     : gfx::Insets::TLBR(mask->taskbar, 0, 0, 0));
  }
  return screen;
}

}  // namespace blink
