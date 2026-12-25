// The drafts of one Midjourney job share a draftGroupId and are shown as one card.
export const isDraftGroup = record => Boolean(record?.draftMembers);

const byIndex = (left, right) => Number(left.midjourneyOutputIndex || 0) - Number(right.midjourneyOutputIndex || 0);

/** The pictures of a group known so far, in order. */
export const draftsOf = (tasks, groupId) => tasks.filter(task => groupId && task?.draftGroupId === groupId).sort(byIndex);

/**
 * One record per group, in the place of its first picture. While a group is
 * being made, or when all of it failed, its first picture stands for it.
 */
export function collapseDraftGroups(tasks) {
  const groups = new Map();
  for (const task of tasks) if (task.draftGroupId) groups.set(task.draftGroupId, [...(groups.get(task.draftGroupId) || []), task]);
  if (!groups.size) return tasks;
  const shown = new Set();
  return tasks.flatMap(task => {
    const groupId = task.draftGroupId;
    if (!groupId) return [task];
    if (shown.has(groupId)) return [];
    shown.add(groupId);
    const members = groups.get(groupId).sort(byIndex);
    const done = members.filter(item => item.status === 'completed');
    if (!done.length) return [members.find(item => item.status !== 'failed') || members[0]];
    return [{ ...done[0], id:`drafts-${groupId}`, draftMembers:done }];
  });
}
