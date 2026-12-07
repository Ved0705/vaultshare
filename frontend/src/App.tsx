import { useDialog } from "./components/DialogProvider";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowRight,
  Archive,
  Check,
  CircleHelp,
  Clock3,
  Folder,
  FolderPlus,
  KeyRound,
  LayoutDashboard,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  MoreHorizontal,
  Plus,
  Search,
  ShieldCheck,
  ShieldEllipsis,
  X,
  Eye,
  Trash2,
  BookOpen,
  Pencil,
} from "lucide-react";
import { api, type AuditEvent, type Folder as VaultFolder, type Vault } from "./api";
import { getSession, signOut } from "./auth";
import { readableError, formatDate, ttlLabel } from "./lib/format";
import ReaderWorkspace from "./components/ReaderWorkspace";
import VaultDetailModal from "./components/VaultDetailModal";
import AuthScreen from "./components/AuthScreen";
import CreateVaultModal from "./components/CreateVaultModal";
import CreateFolderModal from "./components/CreateFolderModal";
import NotificationBell from "./components/NotificationBell";

type View = "vaults" | "folders" | "activity" | "reader";

export default function App() {
  const dialog = useDialog();
  const [authenticated, setAuthenticated] = useState(false);
  const [booting, setBooting] = useState(true);
  const [userEmail, setUserEmail] = useState("");
  const [view, setView] = useState<View>("vaults");
  const [vaults, setVaults] = useState<Vault[]>([]);
  const [folders, setFolders] = useState<VaultFolder[]>([]);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [showFolder, setShowFolder] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [selectedVault, setSelectedVault] = useState<Vault | null>(null);
  const [toast, setToast] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [vaultData, folderData, auditData, me] = await Promise.all([
        api.listVaults(),
        api.listFolders(),
        api.listAudit(),
        api.me(),
      ]);
      setVaults(Array.isArray(vaultData) ? vaultData : []);
      setFolders(folderData?.folders ?? []);
      setEvents(Array.isArray(auditData?.events) ? auditData.events : []);
      setUserEmail(me.email);
    } catch (err) {
      setError(readableError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    getSession()
      .then((session) => {
        if (session) {
          setAuthenticated(true);
        }
        setBooting(false);
      })
      .catch(() => setBooting(false));
  }, []);

  useEffect(() => {
    if (authenticated) void loadData();
  }, [authenticated, loadData]);

  const filteredVaults = useMemo(
    () =>
      vaults.filter((vault) =>
        `${vault.name} ${vault.description ?? ""}`.toLowerCase().includes(query.toLowerCase()),
      ),
    [vaults, query],
  );

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      /* local sign-out still clears this browser session */
    }
    await signOut();
    setAuthenticated(false);
    setVaults([]);
  }

  async function handleVaultAction(vault: Vault, action: "delete" | "revoke") {
    const message =
      action === "delete"
        ? "Permanently destroy this vault and its derived copies? This cannot be undone."
        : "Revoke access to this vault and destroy its derived copies?";
    if (
      !(await dialog.confirm({
        title: action === "delete" ? "Destroy vault?" : "Revoke vault access?",
        message,
        confirmLabel: action === "delete" ? "Destroy vault" : "Revoke access",
        danger: true,
      }))
    )
      return;
    setBusyId(vault.id);
    setError("");
    try {
      if (action === "delete") await api.deleteVault(vault.id);
      else await api.revokeVault(vault.id);
      setToast(action === "delete" ? "Vault destroyed." : "Vault access revoked.");
      await loadData();
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusyId("");
    }
  }

  async function handleRenameFolder(folder: VaultFolder) {
    const input = await dialog.prompt({
      title: "Rename folder",
      label: "Folder name",
      initialValue: folder.name,
      confirmLabel: "Rename",
      maxLength: 100,
    });
    if (input === null) return;
    const name = input.trim();
    if (!name || name === folder.name) return;
    if (name.length > 100) {
      setError("Folder name must contain 1 to 100 characters.");
      return;
    }
    setBusyId(folder.id);
    setError("");
    try {
      await api.updateFolder(folder.id, { name });
      setToast("Folder renamed.");
      await loadData();
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusyId("");
    }
  }

  async function handleDeleteFolder(folder: VaultFolder) {
    const count = vaults.filter((vault) => vault.folderId === folder.id).length;
    const message = `Delete the folder "${folder.name}"? ${count === 0 ? "It is empty." : `Its ${count} vault${count === 1 ? "" : "s"} will move back to Unfiled.`} Vaults are not deleted and their access and expiry settings do not change.`;
    if (
      !(await dialog.confirm({
        title: "Delete folder?",
        message,
        confirmLabel: "Delete folder",
        danger: true,
      }))
    )
      return;
    setBusyId(folder.id);
    setError("");
    try {
      await api.deleteFolder(folder.id);
      setToast("Folder deleted. Its vaults were kept and moved to Unfiled.");
      await loadData();
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusyId("");
    }
  }

  if (booting)
    return (
      <div className="boot-screen">
        <div className="brand-mark">
          <LockKeyhole size={20} />
        </div>
        <LoaderCircle className="spin" size={20} />
      </div>
    );
  if (!authenticated) return <AuthScreen onAuthenticated={() => setAuthenticated(true)} />;

  const activeCount = vaults.filter((vault) => vault.status === "ACTIVE").length;
  const expiringCount = vaults.filter(
    (vault) =>
      vault.expiresAt &&
      new Date(vault.expiresAt).getTime() - Date.now() < 86400000 &&
      new Date(vault.expiresAt).getTime() > Date.now(),
  ).length;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            setView("vaults");
          }}
        >
          <span className="brand-mark">
            <LockKeyhole size={19} strokeWidth={2.3} />
          </span>
          <span>
            vault<span className="brand-light">share</span>
            <sup>V1</sup>
          </span>
        </a>
        <div className="workspace-label">WORKSPACE</div>
        <nav className="side-nav">
          <button
            className={view === "vaults" ? "nav-item active" : "nav-item"}
            onClick={() => setView("vaults")}
          >
            <LayoutDashboard size={17} /> My vaults{" "}
            <span className="nav-count">{vaults.length}</span>
          </button>
          <button
            className={view === "folders" ? "nav-item active" : "nav-item"}
            onClick={() => setView("folders")}
          >
            <Folder size={17} /> Folders <span className="nav-count">{folders.length}</span>
          </button>
          <button
            className={view === "activity" ? "nav-item active" : "nav-item"}
            onClick={() => setView("activity")}
          >
            <Activity size={17} /> Activity
          </button>
          <button
            className={view === "reader" ? "nav-item active" : "nav-item"}
            onClick={() => setView("reader")}
          >
            <BookOpen size={17} /> Shared with me
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="security-note">
            <span className="security-icon">
              <ShieldCheck size={17} />
            </span>
            <div>
              <strong>Private by design</strong>
              <p>Your vaults are encrypted at rest.</p>
            </div>
          </div>
          <div className="profile-row">
            <div className="avatar">{(userEmail[0] || "V").toUpperCase()}</div>
            <div className="profile-copy">
              <strong>{userEmail || "Your account"}</strong>
              <span>Personal workspace</span>
            </div>
            <button className="icon-button" title="Sign out" onClick={handleLogout}>
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>Workspace</span>
            <span className="crumb-slash">/</span>
            <strong>
              {view === "vaults"
                ? "My vaults"
                : view === "folders"
                  ? "Folders"
                  : view === "reader"
                    ? "Shared with me"
                    : "Activity"}
            </strong>
          </div>
          <div className="topbar-right">
            <span className="secure-indicator">
              <span /> End-to-end protected
            </span>
            <NotificationBell
              onNavigate={(audience) => setView(audience === "reader" ? "reader" : "vaults")}
            />
            <button className="help-button" title="Help">
              <CircleHelp size={17} />
            </button>
          </div>
        </header>

        <div className="content-wrap">
          {error && (
            <div className="alert error-alert">
              <ShieldEllipsis size={17} />
              <span>{error}</span>
              <button onClick={() => setError("")}>
                <X size={15} />
              </button>
            </div>
          )}
          {toast && (
            <div className="alert success-alert">
              <Check size={17} />
              <span>{toast}</span>
              <button onClick={() => setToast("")}>
                <X size={15} />
              </button>
            </div>
          )}

          {view === "vaults" && (
            <>
              <section className="page-heading">
                <div>
                  <div className="eyebrow">
                    <span className="eyebrow-dot" /> YOUR PRIVATE SPACE
                  </div>
                  <h1>
                    Everything, <em>under lock.</em>
                  </h1>
                  <p className="page-subtitle">
                    Keep sensitive files and notes in encrypted vaults. Share them with control,
                    then let access expire.
                  </p>
                </div>
                <button className="primary-button" onClick={() => setShowCreate(true)}>
                  <Plus size={17} /> Create a vault
                </button>
              </section>
              <section className="stats-grid">
                <div className="stat-card">
                  <div className="stat-icon">
                    <Archive size={17} />
                  </div>
                  <span className="stat-label">Total vaults</span>
                  <strong>{vaults.length.toString().padStart(2, "0")}</strong>
                  <span className="stat-foot">Across your workspace</span>
                </div>
                <div className="stat-card">
                  <div className="stat-icon green">
                    <ShieldCheck size={17} />
                  </div>
                  <span className="stat-label">Active vaults</span>
                  <strong>{activeCount.toString().padStart(2, "0")}</strong>
                  <span className="stat-foot">Ready when you need them</span>
                </div>
                <div className="stat-card">
                  <div className="stat-icon amber">
                    <Clock3 size={17} />
                  </div>
                  <span className="stat-label">Expiring soon</span>
                  <strong>{expiringCount.toString().padStart(2, "0")}</strong>
                  <span className="stat-foot">Within the next 24 hours</span>
                </div>
              </section>
              <section className="section-heading">
                <div>
                  <h2>Your vaults</h2>
                  <p>Only you can see what lives here.</p>
                </div>
                <div className="toolbar">
                  <label className="search-box">
                    <Search size={16} />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search vaults..."
                    />
                  </label>
                  <button className="secondary-button" onClick={() => setShowFolder(true)}>
                    <FolderPlus size={16} /> New folder
                  </button>
                </div>
              </section>
              {loading ? (
                <div className="loading-state">
                  <LoaderCircle className="spin" size={22} /> Loading your vaults…
                </div>
              ) : filteredVaults.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-art">
                    <LockKeyhole size={25} />
                  </div>
                  <h3>{query ? "No vaults found" : "Your first vault starts here"}</h3>
                  <p>
                    {query
                      ? "Try a different search term."
                      : "Create a private space for a note, credential, or file you need to share securely."}
                  </p>
                  {!query && (
                    <button className="primary-button" onClick={() => setShowCreate(true)}>
                      <Plus size={17} /> Create your first vault
                    </button>
                  )}
                </div>
              ) : (
                <div className="vault-grid">
                  {filteredVaults.map((vault) => (
                    <article className="vault-card" key={vault.id}>
                      <div className="vault-card-top">
                        <div className="vault-file-icon">
                          <KeyRound size={19} />
                        </div>
                        <div className={`status-pill ${vault.status.toLowerCase()}`}>
                          <span />
                          {vault.status.replaceAll("_", " ")}
                        </div>
                        <div className="card-menu">
                          <button
                            className="icon-button"
                            title="Vault actions"
                            onClick={() => handleVaultAction(vault, "revoke")}
                            disabled={busyId === vault.id}
                          >
                            <MoreHorizontal size={18} />
                          </button>
                        </div>
                      </div>
                      <h3>{vault.name}</h3>
                      <p className="vault-description">
                        {vault.description || "Private encrypted content"}
                      </p>
                      <div className="vault-meta">
                        <span>
                          <Clock3 size={14} /> {ttlLabel(vault.overallTtlSeconds)}
                        </span>
                        <span>
                          <Folder size={14} />{" "}
                          {folders.find((folder) => folder.id === vault.folderId)?.name ||
                            "Unfiled"}
                        </span>
                      </div>
                      <div className="vault-card-footer">
                        <span>Created {formatDate(vault.createdAt)}</span>
                        <div className="vault-card-actions">
                          <button className="text-action" onClick={() => setSelectedVault(vault)}>
                            <Eye size={14} /> Open
                          </button>
                          <button
                            className="text-action"
                            disabled={busyId === vault.id}
                            onClick={() => handleVaultAction(vault, "delete")}
                          >
                            Destroy <ArrowRight size={14} />
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </>
          )}

          {view === "reader" && <ReaderWorkspace />}

          {view === "folders" && (
            <>
              <section className="page-heading">
                <div>
                  <div className="eyebrow">
                    <span className="eyebrow-dot" /> ORGANIZE YOUR SPACE
                  </div>
                  <h1>
                    Folders, <em>in order.</em>
                  </h1>
                  <p className="page-subtitle">
                    Group your vaults without changing their access or expiry settings.
                  </p>
                </div>
                <button className="primary-button" onClick={() => setShowFolder(true)}>
                  <Plus size={17} /> New folder
                </button>
              </section>
              <div className="folder-grid">
                {folders.map((folder) => (
                  <div className="folder-card" key={folder.id}>
                    <div className="folder-illustration">
                      <Folder size={23} />
                    </div>
                    <div className="folder-copy">
                      <h3>{folder.name}</h3>
                      <p>{vaults.filter((vault) => vault.folderId === folder.id).length} vaults</p>
                    </div>
                    <div className="folder-actions">
                      <button
                        className="icon-button"
                        title="Rename folder"
                        aria-label={`Rename folder ${folder.name}`}
                        disabled={busyId === folder.id}
                        onClick={() => void handleRenameFolder(folder)}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        className="icon-button"
                        title="Delete folder"
                        aria-label={`Delete folder ${folder.name}`}
                        disabled={busyId === folder.id}
                        onClick={() => void handleDeleteFolder(folder)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              {folders.length === 0 && (
                <div className="empty-state">
                  <div className="empty-art">
                    <Folder size={25} />
                  </div>
                  <h3>No folders yet</h3>
                  <p>Create folders to keep your vaults organized.</p>
                  <button className="primary-button" onClick={() => setShowFolder(true)}>
                    <Plus size={17} /> Create a folder
                  </button>
                </div>
              )}
            </>
          )}

          {view === "activity" && (
            <>
              <section className="page-heading">
                <div>
                  <div className="eyebrow">
                    <span className="eyebrow-dot" /> ACCOUNT HISTORY
                  </div>
                  <h1>
                    A clear <em>paper trail.</em>
                  </h1>
                  <p className="page-subtitle">
                    A personal view of recent activity in your VaultShare account.
                  </p>
                </div>
              </section>
              <div className="activity-panel">
                {events.length === 0 ? (
                  <div className="empty-state compact">
                    <div className="empty-art">
                      <Activity size={24} />
                    </div>
                    <h3>No activity yet</h3>
                    <p>Your recent account events will appear here.</p>
                  </div>
                ) : (
                  events.map((event) => (
                    <div className="activity-row" key={event.id}>
                      <div className="activity-dot">
                        <Activity size={15} />
                      </div>
                      <div className="activity-main">
                        <strong>{event.action.replaceAll("_", " ").toLowerCase()}</strong>
                        <span>
                          {event.method} · {event.route}
                        </span>
                      </div>
                      <span className={event.statusCode >= 400 ? "http-code failed" : "http-code"}>
                        {event.statusCode}
                      </span>
                      <time>{formatDate(event.createdAt)}</time>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
        <footer className="footer">
          <span>
            VAULTSHARE <span className="footer-dot">·</span> PRIVATE BY DEFAULT
          </span>
          <span>Encrypted storage. Controlled access. Your rules.</span>
        </footer>
      </main>

      {showCreate && (
        <CreateVaultModal
          folders={folders}
          onClose={() => setShowCreate(false)}
          onCreated={async () => {
            setShowCreate(false);
            setToast("Your new vault is ready.");
            await loadData();
          }}
        />
      )}
      {showFolder && (
        <CreateFolderModal
          onClose={() => setShowFolder(false)}
          onCreated={async () => {
            setShowFolder(false);
            setToast("Folder created.");
            await loadData();
          }}
        />
      )}
      {selectedVault && (
        <VaultDetailModal
          vault={selectedVault}
          folders={folders}
          onClose={() => setSelectedVault(null)}
          onChanged={async () => {
            await loadData();
          }}
        />
      )}
    </div>
  );
}
