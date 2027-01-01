// Copyright 2027 The fnq Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

#include "chrome/browser/extensions/api/tabs/fnq_mask_tabs.h"

#include <utility>

#include "base/feature_list.h"
#include "brave/browser/containers/containers_service_factory.h"
#include "brave/components/containers/content/browser/storage_partition_utils.h"
#include "brave/components/containers/core/browser/containers_service.h"
#include "brave/components/containers/core/common/features.h"
#include "chrome/browser/profiles/profile.h"
#include "components/fnq_mask/mask.h"
#include "components/fnq_mask/masks.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/web_contents.h"
#include "extensions/common/extension.h"
#include "services/network/public/mojom/network_context.mojom.h"
#include "third_party/fnq/extension_id.h"
#include "url/gurl.h"

namespace extensions {

namespace {

content::StoragePartitionConfig ContainerOf(content::BrowserContext* context,
                                            const std::string& mask_id) {
  return content::StoragePartitionConfig::Create(
      context, containers::kContainersStoragePartitionDomain, mask_id,
      context->IsOffTheRecord());
}

// Tells the network of a container which proxy its mask has now. One that has
// not been opened yet asks for it itself.
void TellProxy(content::BrowserContext* context, const std::string& mask_id) {
  const content::StoragePartitionConfig container =
      ContainerOf(context, mask_id);
  if (content::StoragePartition* partition =
          context->GetStoragePartition(container, /*can_create=*/false)) {
    partition->GetNetworkContext()->SetFnqProxy(
        fnq_mask::Masks::Of(context, container)->proxy);
  }
}

}  // namespace

base::expected<content::StoragePartitionConfig, std::string> PutOnFnqMask(
    const Extension* extension,
    content::BrowserContext* context,
    const GURL& url,
    std::string_view json) {
  if (!extension || extension->id() != fnq::kExtensionId) {
    return base::unexpected("Only fnq can open a tab with a mask.");
  }
  // Pages of the browser and of extensions are never masked.
  if (!url.SchemeIsHTTPOrHTTPS()) {
    return base::unexpected("Only a site can be opened with a mask.");
  }
  base::expected<fnq_mask::Mask, std::string> mask = fnq_mask::ParseMask(json);
  if (!mask.has_value()) {
    return base::unexpected(std::move(mask).error());
  }
  containers::ContainersService* containers =
      base::FeatureList::IsEnabled(containers::features::kContainers)
          ? ContainersServiceFactory::GetForProfile(
                Profile::FromBrowserContext(context))
          : nullptr;
  if (!containers) {
    return base::unexpected("Masks need containers.");
  }
  if (base::expected<void, std::string> kept =
          fnq_mask::Masks::For(context).Keep(*mask);
      !kept.has_value()) {
    return base::unexpected(std::move(kept).error());
  }
  if (!containers->PutMaskContainer(mask->id, mask->name, mask->color,
                                    mask->temporary)) {
    return base::unexpected("The data of this mask is being deleted.");
  }
  TellProxy(context, mask->id);
  return ContainerOf(context, mask->id);
}

std::string SetFnqProxy(const Extension* extension,
                        content::WebContents* contents,
                        const std::string& proxy) {
  if (!extension || extension->id() != fnq::kExtensionId) {
    return "Only fnq can change the proxy of a mask.";
  }
  if (proxy != "none" && !fnq_mask::IsProxy(proxy)) {
    return "Wrong proxy.";
  }
  const std::string id = GetFnqMaskId(contents);
  content::BrowserContext* context = contents->GetBrowserContext();
  if (id.empty() || !fnq_mask::Masks::For(context).SetProxy(
                        id, proxy == "none" ? std::string() : proxy)) {
    return "This tab has no mask.";
  }
  TellProxy(context, id);
  return std::string();
}

std::string GetFnqMaskId(content::WebContents* contents) {
  if (!base::FeatureList::IsEnabled(containers::features::kContainers)) {
    return std::string();
  }
  std::string id = containers::GetContainerIdForWebContents(contents);
  return id.starts_with(fnq_mask::kIdPrefix) ? id : std::string();
}

}  // namespace extensions
