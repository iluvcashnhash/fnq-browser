// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#ifndef THIRD_PARTY_BLINK_RENDERER_CORE_FRAME_FNQ_MASK_SCREEN_H_
#define THIRD_PARTY_BLINK_RENDERER_CORE_FRAME_FNQ_MASK_SCREEN_H_

#include <optional>

#include "third_party/blink/renderer/core/core_export.h"
#include "ui/gfx/geometry/rect.h"

namespace blink {

class LocalFrame;

// The screen that pages are told, whole or without the bars of the system.
// Nothing if this process has no mask. It grows with a window that would not
// fit into it, because pages see the size of their window too.
CORE_EXPORT std::optional<gfx::Rect> FnqMaskScreen(LocalFrame& frame,
                                                   bool available);

}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_CORE_FRAME_FNQ_MASK_SCREEN_H_
