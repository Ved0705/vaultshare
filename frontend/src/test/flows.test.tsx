import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";

vi.mock("../api", () => ({
  api: {
    listMyAccessRequests: vi.fn(),
    openShare: vi.fn(),
    createShare: vi.fn(),
    generateSharePassphrase: vi.fn(),
    listVaults: vi.fn(),
    listFolders: vi.fn(),
    listAudit: vi.fn(),
    me: vi.fn(),
    updateFolder: vi.fn(),
    deleteFolder: vi.fn(),
  },
}));
vi.mock("../auth", () => ({
  getSession: vi.fn(),
  signOut: vi.fn(),
  signIn: vi.fn(),
  signUp: vi.fn(),
  confirmSignUp: vi.fn(),
}));

import { api } from "../api";
import { getSession } from "../auth";
import App from "../App";
import ReaderWorkspace from "../components/ReaderWorkspace";
import ShareVaultModal from "../components/ShareVaultModal";
import { DialogProvider, useDialog } from "../components/DialogProvider";

const mocked = vi.mocked(api);
const withDialogs = (ui: ReactElement) => render(<DialogProvider>{ui}</DialogProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  mocked.listMyAccessRequests.mockResolvedValue({ requests: [], limit: 50, offset: 0 });
});

describe("DialogProvider", () => {
  function Harness() {
    const dialog = useDialog();
    return (
      <>
        <button
          onClick={async () => {
            const ok = await dialog.confirm({ title: "Sure?", message: "Really do it" });
            document.title = ok ? "yes" : "no";
          }}
        >
          ask
        </button>
        <button
          onClick={async () => {
            const name = await dialog.prompt({
              title: "Name",
              label: "New name",
              initialValue: "a",
            });
            document.title = name ?? "cancelled";
          }}
        >
          name
        </button>
      </>
    );
  }

  it("resolves confirm with true or false", async () => {
    const user = userEvent.setup();
    withDialogs(<Harness />);
    await user.click(screen.getByText("ask"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Really do it");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(document.title).toBe("yes"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByText("ask"));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.title).toBe("no"));
  });

  it("resolves prompt with the typed value, or null on cancel", async () => {
    const user = userEvent.setup();
    withDialogs(<Harness />);
    await user.click(screen.getByText("name"));
    const input = screen.getByLabelText("New name");
    await user.clear(input);
    await user.type(input, "Projects");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(document.title).toBe("Projects"));

    await user.click(screen.getByText("name"));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.title).toBe("cancelled"));
  });
});

describe("ReaderWorkspace: open a share", () => {
  it("opens a share and shows its content and limits", async () => {
    const user = userEvent.setup();
    mocked.openShare.mockResolvedValue({
      shareId: "s1",
      shareCode: "CODE123",
      permissions: ["READ"],
      successfulOpenCount: 1,
      remainingAccesses: 4,
      content: "the secret note",
      canRequestWrite: false,
      postOpenExpiresAt: null,
      vaultExpiresAt: null,
    });
    withDialogs(<ReaderWorkspace />);

    await user.type(screen.getByPlaceholderText("Paste the 32-character share code"), " CODE123 ");
    await user.type(screen.getByPlaceholderText("Enter the passphrase"), "pass-phrase-123");
    await user.click(screen.getByRole("button", { name: /verify & open share/i }));

    expect(mocked.openShare).toHaveBeenCalledWith("CODE123", "pass-phrase-123");
    expect(await screen.findByText("the secret note")).toBeInTheDocument();
    expect(screen.getByText("Remaining opens").nextSibling).toHaveTextContent("4");
  });

  it("shows the server error when opening fails", async () => {
    const user = userEvent.setup();
    mocked.openShare.mockRejectedValue(new Error("Invalid share code or passphrase."));
    withDialogs(<ReaderWorkspace />);
    await user.type(screen.getByPlaceholderText("Paste the 32-character share code"), "X");
    await user.type(screen.getByPlaceholderText("Enter the passphrase"), "y");
    await user.click(screen.getByRole("button", { name: /verify & open share/i }));
    expect(await screen.findByText("Invalid share code or passphrase.")).toBeInTheDocument();
  });
});

describe("ShareVaultModal: create a share", () => {
  const vault = {
    id: "v1",
    folderId: null,
    name: "Keys",
    description: null,
    status: "ACTIVE",
    overallTtlSeconds: 3600,
    firstSharedAt: null,
    expiresAt: null,
    expiryPolicy: "DESTROY" as const,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };

  it("creates a share by email and shows the share code", async () => {
    const user = userEvent.setup();
    mocked.generateSharePassphrase.mockResolvedValue({
      passphrase: "generated-pass-phrase",
      entropyBits: 192,
    });
    mocked.createShare.mockResolvedValue({
      id: "share1",
      shareCode: "SHARECODE-XYZ",
      vaultId: "v1",
      readerId: "r1",
      permissions: ["READ"],
      status: "pending",
      maxAccessCount: 5,
      successfulOpenCount: 0,
      postOpenTtlSeconds: 3600,
      sharedAt: "2026-01-01T00:00:00Z",
    });
    withDialogs(<ShareVaultModal vault={vault} onClose={vi.fn()} onCreated={vi.fn()} />);

    await user.type(screen.getByPlaceholderText("reader@example.com"), " reader@example.com ");
    await user.click(screen.getByRole("button", { name: /generate secure passphrase/i }));
    await waitFor(() =>
      expect(screen.getByPlaceholderText("Generate or enter a strong passphrase")).toHaveValue(
        "generated-pass-phrase",
      ),
    );
    await user.click(screen.getByRole("button", { name: /create share/i }));

    expect(mocked.createShare).toHaveBeenCalledWith(
      "v1",
      expect.objectContaining({
        readerEmail: "reader@example.com",
        permissions: ["READ"],
        passphrase: "generated-pass-phrase",
      }),
    );
    expect(await screen.findByText(/SHARECODE-XYZ/)).toBeInTheDocument();
  });
});

describe("App: rename a folder", () => {
  it("renames a folder through the dialog and reloads", async () => {
    const user = userEvent.setup();
    vi.mocked(getSession).mockResolvedValue({} as never);
    mocked.listVaults.mockResolvedValue([]);
    mocked.listFolders
      .mockResolvedValueOnce({ folders: [{ id: "f1", name: "Old name" }] })
      .mockResolvedValue({ folders: [{ id: "f1", name: "New name" }] });
    mocked.listAudit.mockResolvedValue({ events: [], limit: 25, offset: 0 });
    mocked.me.mockResolvedValue({ id: "u1", email: "owner@example.com", emailVerified: true });
    mocked.updateFolder.mockResolvedValue({ id: "f1", name: "New name" });

    withDialogs(<App />);
    await user.click(await screen.findByRole("button", { name: /folders/i }));
    await user.click(await screen.findByRole("button", { name: "Rename folder Old name" }));

    const dialog = screen.getByRole("dialog");
    const input = within(dialog).getByLabelText("Folder name");
    await user.clear(input);
    await user.type(input, "New name");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));

    expect(mocked.updateFolder).toHaveBeenCalledWith("f1", { name: "New name" });
    expect(await screen.findByText("Folder renamed.")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "New name" })).toBeInTheDocument();
  });
});
