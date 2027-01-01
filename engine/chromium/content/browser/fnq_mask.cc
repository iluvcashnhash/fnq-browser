// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#include "content/browser/fnq_mask.h"

#include "components/fnq_mask/mask.h"
#include "components/fnq_mask/user_agent.h"
#include "content/browser/process_lock.h"
#include "content/browser/renderer_host/frame_tree_node.h"
#include "content/browser/renderer_host/render_frame_host_impl.h"
#include "content/browser/storage_partition_impl.h"
#include "content/public/browser/content_browser_client.h"
#include "content/public/browser/render_process_host.h"
#include "content/public/common/content_client.h"
#include "content/public/common/url_constants.h"
#include "net/http/http_util.h"
#include "services/network/public/mojom/network_context.mojom.h"
#include "ui/base/l10n/l10n_util.h"
#include "url/gurl.h"

namespace content {

const fnq_mask::Mask* GetFnqMask(StoragePartition* partition) {
  if (!partition) {
    return nullptr;
  }
  return GetContentClient()->browser()->GetFnqMask(
      static_cast<StoragePartitionImpl*>(partition)->browser_context(),
      partition->GetConfig());
}

const fnq_mask::Mask* GetFnqMask(FrameTreeNode* frame) {
  return frame ? GetFnqMask(frame->current_frame_host()->GetStoragePartition())
               : nullptr;
}

const fnq_mask::Mask* GetFnqMask(RenderProcessHost& process) {
  const GURL site = process.GetProcessLock().GetProcessLockURL();
  if (site.SchemeIs(kChromeUIScheme) ||
      site.SchemeIs(kChromeUIUntrustedScheme) ||
      site.SchemeIs(kChromeDevToolsScheme) ||
      site.SchemeIs("chrome-extension")) {
    return nullptr;
  }
  return GetFnqMask(process.GetStoragePartition());
}

std::string GetFnqMaskLocale(const fnq_mask::Mask& mask) {
  return l10n_util::CheckAndResolveLocale(
             mask.languages.front(),
             l10n_util::CheckLocaleMode::kUseKnownLocalesList)
      .value_or("en-US");
}

void WearFnqMask(const fnq_mask::Mask& mask,
                 network::mojom::NetworkContextParams& params) {
  params.user_agent = fnq_mask::UserAgent(mask);
  // Made as ProfileNetworkContextService makes the real one.
  params.accept_language = net::HttpUtil::GenerateAcceptLanguageHeader(
      net::HttpUtil::ExpandLanguageList(fnq_mask::LanguageList(mask)));
  params.fnq_proxy = mask.proxy;
}

}  // namespace content
