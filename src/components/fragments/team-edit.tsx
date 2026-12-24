import type { PropsWithChildren } from '@kitajs/html';
import { Modal } from '../modal';

interface TeamEditTeam {
  slug: string;
  name: string;
  description: string | null;
}

interface TeamEditMember {
  role: string;
  user: { id: string; displayName: string; email: string };
}

interface TeamEditProps {
  team: TeamEditTeam;
  isOwner: boolean;
  members?: TeamEditMember[];
}

export function TeamEdit({ team, isOwner, members = [] }: PropsWithChildren<TeamEditProps>) {
  const transferCandidates = members.filter((m) => m.role !== 'owner');
  return (
    <Modal title="Edit Team">
      <form
        method="post"
        action={`/teams/${team.slug}`}
        hx-post={`/teams/${team.slug}`}
        hx-target="find .modal-errors"
        hx-swap="innerHTML"
      >
        <div class="modal-errors" aria-live="polite"></div>
        <label for="teamName">Team Name</label>
        <input
          type="text"
          id="teamName"
          name="name"
          required
          minlength="2"
          maxlength="50"
          value={team.name}
          autofocus
        />

        <label for="teamDescription">Description (optional)</label>
        <textarea
          safe
          id="teamDescription"
          name="description"
          rows="3"
          placeholder="What is this team for?"
        >
          {team.description || ''}
        </textarea>

        <div class="form-actions">
          <button type="button" class="secondary" data-modal-close="remove">
            Cancel
          </button>
          <button type="submit">Save Changes</button>
        </div>
      </form>

      {isOwner && (
        <>
          {transferCandidates.length > 0 && (
            <>
              <hr />
              <div class="transfer-zone" style="margin-top: 1rem;">
                <h4>Transfer Ownership</h4>
                <p>
                  <small>Promote another member to owner. You will become a team admin.</small>
                </p>
                <form
                  method="post"
                  hx-post={`/teams/${team.slug}/transfer-ownership`}
                  hx-target="dialog[open] .modal-errors"
                  hx-swap="innerHTML"
                  hx-confirm="Transfer team ownership to the selected member? You will become an admin."
                >
                  <label for="transferOwnerSelect" class="sr-only">
                    Select new owner
                  </label>
                  <select id="transferOwnerSelect" name="newOwnerId" required>
                    <option value="">Choose a member…</option>
                    {transferCandidates.map((m) => (
                      <option safe value={m.user.id}>
                        {m.user.displayName} ({m.user.email})
                      </option>
                    ))}
                  </select>
                  <button type="submit" class="secondary outline">
                    Transfer Ownership
                  </button>
                </form>
              </div>
            </>
          )}
          <hr />
          <div class="danger-zone" style="margin-top: 1rem;">
            <h4>Danger Zone</h4>
            <p>
              <small>Once you delete a team, there is no going back. Please be certain.</small>
            </p>
            <form
              method="post"
              hx-post={`/teams/${team.slug}/delete`}
              hx-target="dialog[open] .modal-errors"
              hx-swap="innerHTML"
              hx-confirm="Are you sure you want to delete this team? This will delete all boards, columns, and tasks associated with it. This action cannot be undone."
            >
              <button type="submit" class="contrast danger">
                Delete Team
              </button>
            </form>
          </div>
        </>
      )}
    </Modal>
  );
}
