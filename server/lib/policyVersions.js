import SitePolicyVersion from '../models/SitePolicyVersion.js';

/* The one write path for editing a live policy.

   Orders snapshot the version NUMBER of every policy the customer accepted,
   so a version bump must never destroy the text it supersedes — that would
   turn policyAcceptance into an audit trail that cannot be honored. Both
   editors (the admin PUT and seed-policies --update) go through here. */

// Copy the policy's CURRENT text into the immutable archive. Idempotent:
// re-archiving the same (key, version) is a no-op, not a duplicate.
export async function archiveSupersededPolicy(policy) {
  await SitePolicyVersion.updateOne(
    { key: policy.key, version: policy.version },
    {
      $setOnInsert: {
        title: policy.title,
        content: policy.content,
        supersededAt: new Date(),
      },
    },
    { upsert: true }
  );
}

// Apply a title/content edit: archive first when the content changes, then
// bump the version. Title-only edits change neither version nor archive.
// Returns true when the content (and therefore the version) changed.
export async function applyPolicyEdit(policy, { title, content }) {
  const contentChanged = policy.content !== content;
  if (contentChanged) await archiveSupersededPolicy(policy);
  policy.title = title;
  policy.content = content;
  if (contentChanged) policy.version += 1;
  await policy.save();
  return contentChanged;
}
