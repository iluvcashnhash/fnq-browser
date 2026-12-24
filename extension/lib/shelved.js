/**
 * Everything that lies on the shelves of one folder, or of all of them with null. `ask` sends a request to the host.
 * A host from before the shelves does not know the request. The rest of fnq still works with it, so that is `old` and no error.
 */
export async function shelved(ask, folder = null) {
  const all = [];
  for (let offset = 0; offset !== null;) {
    let page;
    try { page = await ask({ op: "shelf_list", folder, offset }); } catch (e) {
      if (e.code === "invalid" && e.message.includes("unknown variant")) return { groups: [], things: [], old: true };
      throw e;
    }
    all.push(...page.entries);
    offset = page.next;
  }
  return { groups: all.filter((x) => x.type === "group"), things: all.filter((x) => x.type === "thing") };
}
