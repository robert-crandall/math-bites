import type { JSX } from "@solidjs/web";
import {
  createContext,
  createSignal,
  onSettled,
  useContext,
  type Accessor,
} from "solid-js";
import {
  api,
  onSessionAlertChange,
  syncSessionUser,
  type LoginRequest,
  type RegisterRequest,
  type SessionAlert,
  type User,
} from "./api/client";

export function oauth2SignOutUrl(): string {
  const origin = window.location.origin;
  const signInUrl = `${origin}/oauth2/sign_in?rd=${encodeURIComponent(`${origin}/`)}`;
  return `/oauth2/sign_out?rd=${encodeURIComponent(signInUrl)}`;
}

export interface AuthStore {
  ready: Accessor<boolean>;
  user: Accessor<User | null>;
  registrationOpen: Accessor<boolean>;
  cloudflareAccessEnabled: Accessor<boolean>;
  forwardAuthEnabled: Accessor<boolean>;
  sessionExpired: Accessor<boolean>;
  sessionAlert: Accessor<SessionAlert>;
  login: (input: LoginRequest) => Promise<{ error?: string }>;
  register: (input: RegisterRequest) => Promise<{ error?: string }>;
  logout: () => Promise<{ error?: string }>;
}

const AuthContext = createContext<AuthStore>();

export function AuthProvider(props: { children: JSX.Element }) {
  const [ready, setReady] = createSignal(false);
  const [user, setUser] = createSignal<User | null>(null);
  const [registrationOpen, setRegistrationOpen] = createSignal(false);
  const [cloudflareAccessEnabled, setCloudflareAccessEnabled] =
    createSignal(false);
  const [forwardAuthEnabled, setForwardAuthEnabled] = createSignal(false);
  const [sessionAlert, setSessionAlert] = createSignal<SessionAlert>(null);

  function updateUser(next: User | null) {
    syncSessionUser(next?.id ?? null);
    setUser(next);
  }

  async function refreshBootstrap() {
    const [appRes, meRes] = await Promise.allSettled([
      api.GET("/api/app"),
      api.GET("/api/auth/me"),
    ]);
    if (appRes.status === "fulfilled" && appRes.value.data) {
      setRegistrationOpen(appRes.value.data.registrationOpen);
      setCloudflareAccessEnabled(appRes.value.data.cloudflareAccessEnabled);
      setForwardAuthEnabled(Boolean(appRes.value.data.forwardAuthEnabled));
    }
    updateUser(meRes.status === "fulfilled" ? (meRes.value.data ?? null) : null);
    setReady(true);
  }

  onSettled(() => {
    const unsubscribe = onSessionAlertChange(setSessionAlert);
    void refreshBootstrap();
    return unsubscribe;
  });

  async function login(input: LoginRequest): Promise<{ error?: string }> {
    try {
      const { data, error } = await api.POST("/api/auth/login", { body: input });
      if (error || !data) {
        return { error: error?.error ?? "Unable to sign in." };
      }
      updateUser(data);
      return {};
    } catch {
      return { error: "Could not reach the server to sign in." };
    }
  }

  async function register(input: RegisterRequest): Promise<{ error?: string }> {
    let created: User;
    try {
      const { data, error } = await api.POST("/api/auth/register", { body: input });
      if (error || !data) {
        return { error: error?.error ?? "Unable to create account." };
      }
      created = data;
    } catch {
      return { error: "Could not reach the server to create your account." };
    }
    updateUser(created);
    try {
      const appRes = await api.GET("/api/app");
      if (appRes.data) {
        setRegistrationOpen(appRes.data.registrationOpen);
      }
    } catch {
      // Optional post-register bootstrap refresh; keep the signed-in session active.
    }
    return {};
  }

  async function logout(): Promise<{ error?: string }> {
    let logoutUrl: string | null | undefined;
    try {
      const { data, error, response } = await api.POST("/api/auth/logout");
      if (error || !response.ok) {
        return { error: error?.error ?? "Unable to sign out." };
      }
      logoutUrl = data?.logoutUrl;
    } catch {
      return { error: "Could not reach the server to sign out." };
    }
    updateUser(null);
    if (logoutUrl) {
      window.location.assign(
        logoutUrl === "/oauth2/sign_out" ? oauth2SignOutUrl() : logoutUrl,
      );
      return {};
    }
    try {
      const appRes = await api.GET("/api/app");
      if (appRes.data) {
        setRegistrationOpen(appRes.data.registrationOpen);
        setCloudflareAccessEnabled(appRes.data.cloudflareAccessEnabled);
        setForwardAuthEnabled(Boolean(appRes.data.forwardAuthEnabled));
      }
    } catch {
      // Optional post-logout bootstrap refresh.
    }
    return {};
  }

  const store: AuthStore = {
    ready,
    user,
    registrationOpen,
    cloudflareAccessEnabled,
    forwardAuthEnabled,
    sessionExpired: () => sessionAlert() !== null,
    sessionAlert,
    login,
    register,
    logout,
  };

  return <AuthContext value={store}>{props.children}</AuthContext>;
}

export function useAuth(): AuthStore {
  const store = useContext(AuthContext);
  if (!store) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }
  return store;
}
