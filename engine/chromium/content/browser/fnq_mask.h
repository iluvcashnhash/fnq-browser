// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#ifndef CONTENT_BROWSER_FNQ_MASK_H_
#define CONTENT_BROWSER_FNQ_MASK_H_

#include <string>

#include "services/network/public/mojom/network_context.mojom-forward.h"

namespace fnq_mask {
struct Mask;
}

namespace content {

class FrameTreeNode;
class RenderProcessHost;
class StoragePartition;

// The mask that pages in `partition` wear. Null if there is none.
const fnq_mask::Mask* GetFnqMask(StoragePartition* partition);
const fnq_mask::Mask* GetFnqMask(FrameTreeNode* frame);

// The same for a process, but never for one with pages of the browser or of an
// extension, which can also be opened in a container.
const fnq_mask::Mask* GetFnqMask(RenderProcessHost& process);

// The language of a browser whose owner has the languages of this mask. Blink
// says it in Intl, in messages of forms and the like.
std::string GetFnqMaskLocale(const fnq_mask::Mask& mask);

// Headers and the way out of a container.
void WearFnqMask(const fnq_mask::Mask& mask,
                 network::mojom::NetworkContextParams& params);

}  // namespace content

#endif  // CONTENT_BROWSER_FNQ_MASK_H_
