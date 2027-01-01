// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#ifndef CHROME_BROWSER_EXTENSIONS_API_TABS_FNQ_MASK_TABS_H_
#define CHROME_BROWSER_EXTENSIONS_API_TABS_FNQ_MASK_TABS_H_

#include <string>
#include <string_view>

#include "base/types/expected.h"
#include "content/public/browser/storage_partition_config.h"

class GURL;

namespace content {
class BrowserContext;
class WebContents;
}  // namespace content

namespace extensions {

class Extension;

// What fnq says as `fnqMask` in chrome.tabs.create(): keeps the mask, makes its
// container and returns where the tab has to open. Every other extension, page
// and mask gets an error, and then no tab may open at all.
base::expected<content::StoragePartitionConfig, std::string> PutOnFnqMask(
    const Extension* extension,
    content::BrowserContext* context,
    const GURL& url,
    std::string_view json);

// What fnq says as `fnqProxy` in chrome.tabs.update(): another way out for the
// mask of this tab and so for all tabs that wear it, at once. "none" is the
// usual network, "wait" keeps everything back until an address comes. Returns
// an error, or nothing if it went well.
std::string SetFnqProxy(const Extension* extension,
                        content::WebContents* contents,
                        const std::string& proxy);

// What fnq reads as `fnqMask` of a tab: the id of its mask, or nothing for an
// ordinary one.
std::string GetFnqMaskId(content::WebContents* contents);

}  // namespace extensions

#endif  // CHROME_BROWSER_EXTENSIONS_API_TABS_FNQ_MASK_TABS_H_
