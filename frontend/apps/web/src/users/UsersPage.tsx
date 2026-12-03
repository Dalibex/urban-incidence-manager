import type { components } from '@urbanpulse/api-client';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { LoadFailure, RefreshFailure } from '../components/LoadFailure';
import styles from '../incidents/Incidents.module.css';
import { ROLE_LABELS } from '../layout/role-labels';
import { apiPageOf, pageCountText, pageFrom, Pagination } from '../lists/Pagination';
import { listCountOf, ResultCount } from '../lists/ResultCount';
import { useResultsFocus } from '../lists/results-focus';
import { followRowPrimary, ROW_PRIMARY } from '../lists/row-click';
import { useShownParams } from '../lists/shown-params';
import { TableColumns, TableScroller, TableSkeleton, type Column } from '../lists/Table';
import tableStyles from '../lists/Table.module.css';
import { useSession } from '../session/SessionContext';
import { CreateUserForm } from './CreateUserForm';
import { filtersFrom, hasFilters, withFilters, type UserFilters } from './user-filters';
import { USERS_PAGE_SIZE, useReloadUsers, useUserPage } from './user-queries';
import { UserEditor } from './UserEditor';
import { UserFilterBar } from './UserFilterBar';
import userStyles from './Users.module.css';

type User = components['schemas']['UserResponse'];

const PAGE_PARAM = 'page';

/** The columns of the table, shared by the skeleton so it has the same shape. */
const COLUMNS: readonly Column[] = [
  { label: 'Name', width: '30%' },
  { label: 'Email', width: '34%' },
  { label: 'Role', width: '20%' },
  { label: 'Status', width: '16%' },
];

const NOUN = ['user', 'users'] as const;

/**
 * The administrator's users screen (#191, RF01, RF02): every account with its role and whether it
 * can sign in, and the forms to create a staff account and to change one. The filters and the page
 * are in the address, so reloading or going back keeps them.
 */
export function UsersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = filtersFrom(searchParams);
  const page = pageFrom(searchParams.get(PAGE_PARAM));
  const users = useUserPage(apiPageOf(page, USERS_PAGE_SIZE), filters);
  // The empty states describe the rows on screen, which are those of the address before while the
  // next page loads.
  const shownParams = useShownParams(searchParams, users.isPlaceholderData);
  const { user: signedIn } = useSession();
  const firstFilter = useRef<HTMLInputElement>(null);
  // `Button` takes no ref, so the focus is found through the element that holds it.
  const newAccount = useRef<HTMLDivElement>(null);
  const [creating, setCreating] = useState(false);
  // The account whose editor is open. Here, not in the table, because the buttons of the header and
  // of the editor share the one primary action of the view.
  const [editingId, setEditingId] = useState<string | null>(null);
  // Another page or other filters show other rows: an editor left open would reopen by itself.
  const viewKey = searchParams.toString();
  const [seenViewKey, setSeenViewKey] = useState(viewKey);
  if (viewKey !== seenViewKey) {
    setSeenViewKey(viewKey);
    setEditingId(null);
  }
  // A reload that no longer lists the edited account closes its editor, so it does not come back
  // by itself with the row, and the header and the table agree on whether one is open.
  if (
    editingId !== null &&
    users.data &&
    !users.isPlaceholderData &&
    !users.data.content.some((row) => row.id === editingId)
  ) {
    setEditingId(null);
  }
  const editorOpen = editingId !== null;
  const keepFocusAfterReload = useRef(false);
  const reload = useReloadUsers();

  // The reload after a closed panel can remove the row whose button had the focus. The filters are
  // the nearest control left, so a keyboard user does not start again from the top of the page.
  useEffect(() => {
    if (keepFocusAfterReload.current && !users.isFetching) {
      keepFocusAfterReload.current = false;
      if (document.activeElement === document.body) {
        firstFilter.current?.focus();
      }
    }
  }, [users.data, users.isFetching]);
  // After the effect above, which moves the focus to the filters when a reload removes a row.
  const resultsFocus = useResultsFocus();

  const goTo = (target: number) => {
    const next = new URLSearchParams(searchParams);
    if (target === 1) {
      next.delete(PAGE_PARAM);
    } else {
      next.set(PAGE_PARAM, String(target));
    }
    setSearchParams(next);
  };

  // Other filters give other pages, so a change starts again on the first one.
  const changeFilters = (next: UserFilters) => {
    const params = withFilters(searchParams, next);
    params.delete(PAGE_PARAM);
    setSearchParams(params);
  };

  // The button of an empty state goes away when pressed: the first filter keeps a keyboard user
  // in the bar.
  const focusFirstFilter = () => firstFilter.current?.focus();

  const closeCreateForm = () => {
    setCreating(false);
    // The button was replaced by the form while it was open: it gets the focus back once it is shown.
    requestAnimationFrame(() => newAccount.current?.querySelector('button')?.focus());
  };

  return (
    <section className={styles.page} aria-labelledby="page-title">
      <header className={`${styles.header} ${userStyles.header}`}>
        <div>
          <h1 id="page-title" className={styles.pageTitle}>
            Users
          </h1>
          <p className={styles.lead}>Accounts, roles and access.</p>
        </div>
        <div ref={newAccount}>
          {/* The form is titled the same: while it is open there is one primary action in the view,
              and an open editor has its own, so this one steps back. */}
          {!creating && (
            <Button
              variant={editorOpen ? 'secondary' : 'primary'}
              label="New staff account"
              onPress={() => setCreating(true)}
            />
          )}
        </div>
      </header>

      {creating && (
        <CreateUserForm
          onClose={closeCreateForm}
          onShowInList={(email) => {
            closeCreateForm();
            changeFilters({ email });
            // The list may be cached from before the account was created.
            void reload();
          }}
        />
      )}

      <UserFilterBar filters={filters} onChange={changeFilters} firstFilterRef={firstFilter} />

      <ResultCount count={listCountOf(users)} noun={NOUN} />

      {users.isPending ? (
        <TableSkeleton what="users" columns={COLUMNS} rows={USERS_PAGE_SIZE} />
      ) : (
        <div className={tableStyles.results} {...resultsFocus}>
          {/* A failed reload keeps the list and an open editor, with what was typed in it (#276). */}
          {users.isRefetchError && (
            <RefreshFailure
              what="The users"
              error={users.error}
              shownSince={users.dataUpdatedAt}
              retrying={users.isFetching}
              onRetry={() => void users.refetch()}
            />
          )}
          {users.isLoadingError ? (
            <LoadFailure
              what="The users"
              error={users.error}
              retrying={users.isFetching}
              onRetry={() => void users.refetch()}
            />
          ) : users.data.page.totalElements === 0 && hasFilters(filtersFrom(shownParams)) ? (
            <EmptyState
              title="No users match these filters"
              description="Change the filters, or clear them to see every account."
              action={{
                label: 'Clear filters',
                onPress: () => {
                  focusFirstFilter();
                  changeFilters({});
                },
              }}
            />
          ) : users.data.page.totalElements === 0 ? (
            <EmptyState
              title="There are no users yet"
              description="Create a staff account to start."
            />
          ) : users.data.content.length === 0 ? (
            <EmptyState
              title={`Page ${pageFrom(shownParams.get(PAGE_PARAM))} has no users`}
              description={pageCountText(users.data.page.totalPages)}
              action={{
                label: 'Go to the first page',
                onPress: () => {
                  focusFirstFilter();
                  goTo(1);
                },
              }}
            />
          ) : (
            <>
              <UserTable
                rows={users.data.content}
                loading={users.isPlaceholderData}
                signedInId={signedIn?.id}
                editingId={editingId}
                onEdit={setEditingId}
                // The form is the primary action while it is open.
                savePrimary={!creating}
                onReloading={() => {
                  keepFocusAfterReload.current = true;
                }}
              />
              <Pagination
                label="Pages of the users"
                page={page}
                totalPages={users.data.page.totalPages}
                onGoTo={goTo}
              />
            </>
          )}
        </div>
      )}
    </section>
  );
}

interface UserTableProps {
  rows: User[];
  loading: boolean;
  signedInId: string | undefined;
  /** The account whose editor is open. */
  editingId: string | null;
  onEdit: (userId: string | null) => void;
  /** Whether *Save changes* of the editor is the primary action of the view. */
  savePrimary: boolean;
  /** The lists are reloading because a panel closed after a change. */
  onReloading: () => void;
}

function UserTable({
  rows,
  loading,
  signedInId,
  editingId,
  onEdit,
  savePrimary,
  onReloading,
}: UserTableProps) {
  const reload = useReloadUsers();
  // A saved change leaves the lists out of date; they reload when the panel closes, not before.
  const unsaved = useRef(false);
  const reloadIfSaved = () => {
    if (unsaved.current) {
      unsaved.current = false;
      onReloading();
      void reload();
    }
  };
  const editButtons = useRef(new Map<string, HTMLButtonElement>());

  const captionId = useId();

  const close = (userId: string) => {
    onEdit(null);
    // The panel took the focus when it opened; it goes back to the row that opened it.
    editButtons.current.get(userId)?.focus();
    reloadIfSaved();
  };

  return (
    <div className={tableStyles.tableBox}>
      <TableScroller labelledBy={captionId}>
        <table className={tableStyles.table} aria-busy={loading}>
          <caption id={captionId} className={styles.visuallyHidden}>
            Users, by name
          </caption>
          <TableColumns columns={COLUMNS} />
          <tbody>
            {rows.map((user) => {
              const own = user.id === signedInId;
              const editing = editingId === user.id;
              const rowOpens = editingId === null;
              const role = ROLE_LABELS[user.role];
              return (
                <Fragment key={user.id}>
                  {/* A row opens the editor only while none is open: a stray click, say to copy an
                      email, must not close an open editor and lose what was typed. The names still
                      close it or switch to another account. */}
                  <tr
                    className={`${rowOpens ? tableStyles.clickable : ''} ${user.enabled ? '' : userStyles.deactivated}`}
                    onClick={rowOpens ? followRowPrimary : undefined}
                  >
                    <td title={own ? `${user.name} (you)` : user.name}>
                      <button
                        {...ROW_PRIMARY}
                        ref={(button) => {
                          if (button) {
                            editButtons.current.set(user.id, button);
                          } else {
                            editButtons.current.delete(user.id);
                          }
                        }}
                        type="button"
                        className={tableStyles.primary}
                        aria-expanded={editing}
                        onClick={() => {
                          onEdit(editing ? null : user.id);
                          reloadIfSaved();
                        }}
                      >
                        <span className={styles.visuallyHidden}>Edit</span> {user.name}
                      </button>
                      {own && <span className={userStyles.you}> (you)</span>}
                    </td>
                    <td className={userStyles.email} title={user.email}>
                      {user.email}
                    </td>
                    <td title={role}>{role}</td>
                    <td>
                      <span
                        className={`${userStyles.status} ${user.enabled ? userStyles.active : userStyles.inactive}`}
                      >
                        {user.enabled ? 'Active' : 'Deactivated'}
                      </span>
                    </td>
                  </tr>
                  {editing && (
                    <tr className={tableStyles.panelRow}>
                      <td colSpan={COLUMNS.length}>
                        <UserEditor
                          user={user}
                          own={own}
                          savePrimary={savePrimary}
                          onSaved={() => {
                            unsaved.current = true;
                          }}
                          onClose={() => close(user.id)}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </TableScroller>
    </div>
  );
}
