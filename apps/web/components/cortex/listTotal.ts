// cortex: 側欄清單旁的數字要包含所有子清單。
// shortcut: 同一筆書籤同時放在父清單和子清單時會被算兩次；要精確得在伺服器端去重後再算。
interface Node {
  item: { id: string };
  children: Node[];
}

export function listTotal(node: Node, stats?: Map<string, number>): number | undefined {
  if (!stats) return undefined;
  return node.children.reduce(
    (sum, child) => sum + (listTotal(child, stats) ?? 0),
    stats.get(node.item.id) ?? 0,
  );
}
