"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Loader2, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

interface AuthFormProps {
  mode: "login" | "register";
}

const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const { login, register, loginAsGuest, ensureSession } = useAuth();

  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<{
    username?: string;
    email?: string;
    password?: string;
  }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGuestLoading, setIsGuestLoading] = useState(false);

  useEffect(() => {
    let active = true;
    void ensureSession().then((sessionUser) => {
      if (active && sessionUser) {
        router.replace("/app");
      }
    });
    return () => {
      active = false;
    };
  }, [ensureSession, router]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = setTimeout(() => {
      setCooldownSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [cooldownSeconds]);

  function validate(): boolean {
    const errors: { username?: string; email?: string; password?: string } = {};
    const trimmedUser = username.trim();

    if (mode === "register") {
      if (!USERNAME_RE.test(trimmedUser)) {
        errors.username = "Use 3–20 letters, numbers, or underscores.";
      }
      if (password.length < 10) {
        errors.password = "Password must be at least 10 characters.";
      }
      const trimmedEmail = email.trim();
      if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        errors.email = "Enter a valid email address.";
      }
    } else {
      if (!trimmedUser) {
        errors.username = "Enter your username or email.";
      }
      if (!password) {
        errors.password = "Enter your password.";
      }
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (cooldownSeconds > 0 || isSubmitting) return;
    setServerError(null);
    if (!validate()) return;

    setIsSubmitting(true);
    try {
      if (mode === "login") {
        await login(username, password);
      } else {
        await register({
          username,
          password,
          ...(email.trim() ? { email } : {}),
        });
      }
      router.push("/app");
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        const secs = err.retryAfterMs
          ? Math.max(1, Math.ceil(err.retryAfterMs / 1000))
          : 60;
        setCooldownSeconds(secs);
        setServerError(
          `Too many attempts. Please wait ${secs}s before trying again.`
        );
      } else {
        setServerError(
          err instanceof Error ? err.message : "Something went wrong."
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleGuest() {
    if (isGuestLoading || isSubmitting) return;
    setServerError(null);
    setIsGuestLoading(true);
    try {
      await loginAsGuest();
      router.push("/app");
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        const secs = err.retryAfterMs
          ? Math.max(1, Math.ceil(err.retryAfterMs / 1000))
          : 60;
        setCooldownSeconds(secs);
        setServerError(`Too many requests. Please wait ${secs}s.`);
      } else {
        setServerError(
          err instanceof Error ? err.message : "Could not start guest session."
        );
      }
    } finally {
      setIsGuestLoading(false);
    }
  }

  const isRegister = mode === "register";

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-sidebar px-4 py-12">
      <div className="w-full max-w-sm">
        <Link
          href="/"
          className="mb-6 flex items-center justify-center gap-2 font-semibold tracking-tight text-foreground"
        >
          <span className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <MessageSquare className="size-3.5" strokeWidth={1.75} />
          </span>
          <span className="text-sm">RelayChat</span>
        </Link>

        <div className="rounded-lg border border-border bg-card p-6 shadow-sm">
          <div className="mb-5">
            <h1 className="text-xl font-semibold tracking-tight">
              {isRegister ? "Create an account" : "Sign in"}
            </h1>
            <p className="mt-1 text-[13px] text-muted-foreground">
              {isRegister
                ? "Start messaging across rooms and direct messages."
                : "Enter your credentials to open RelayChat."}
            </p>
          </div>

          {serverError && (
            <div
              role="alert"
              className="mb-4 rounded-md border border-destructive/30 bg-destructive-soft px-3 py-2 text-[13px] text-destructive-soft-foreground"
            >
              {cooldownSeconds > 0
                ? `Too many attempts. Try again in ${cooldownSeconds}s.`
                : serverError}
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="auth-username"
                className="block text-[13px] font-medium text-foreground"
              >
                {isRegister ? "Username" : "Username or email"}
              </label>
              <Input
                id="auth-username"
                name="username"
                autoComplete="username"
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={isRegister ? "alex_dev" : "alex_dev"}
                aria-invalid={Boolean(fieldErrors.username)}
                aria-describedby={
                  fieldErrors.username ? "auth-username-error" : undefined
                }
              />
              {fieldErrors.username && (
                <p
                  id="auth-username-error"
                  className="text-xs text-destructive-soft-foreground"
                >
                  {fieldErrors.username}
                </p>
              )}
            </div>

            {isRegister && (
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-email"
                  className="block text-[13px] font-medium text-foreground"
                >
                  Email{" "}
                  <span className="font-normal text-muted-foreground">
                    (optional)
                  </span>
                </label>
                <Input
                  id="auth-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alex@example.com"
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={
                    fieldErrors.email ? "auth-email-error" : undefined
                  }
                />
                {fieldErrors.email && (
                  <p
                    id="auth-email-error"
                    className="text-xs text-destructive-soft-foreground"
                  >
                    {fieldErrors.email}
                  </p>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="auth-password"
                className="block text-[13px] font-medium text-foreground"
              >
                Password
              </label>
              <div className="relative">
                <Input
                  id="auth-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={
                    isRegister ? "new-password" : "current-password"
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    isRegister ? "At least 10 characters" : "Enter password"
                  }
                  className="pr-10"
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={
                    fieldErrors.password ? "auth-password-error" : undefined
                  }
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? (
                    <EyeOff className="size-4" strokeWidth={1.5} />
                  ) : (
                    <Eye className="size-4" strokeWidth={1.5} />
                  )}
                </button>
              </div>
              {fieldErrors.password && (
                <p
                  id="auth-password-error"
                  className="text-xs text-destructive-soft-foreground"
                >
                  {fieldErrors.password}
                </p>
              )}
            </div>

            <Button
              type="submit"
              className="w-full"
              disabled={isSubmitting || cooldownSeconds > 0}
            >
              {isSubmitting && <Loader2 className="size-4 animate-spin" />}
              {cooldownSeconds > 0
                ? `Retry in ${cooldownSeconds}s`
                : isRegister
                  ? "Create account"
                  : "Sign in"}
            </Button>
          </form>

          <div className="my-4 flex items-center gap-3">
            <div className="h-px flex-1 bg-border" />
            <span className="text-xs text-muted-foreground">or</span>
            <div className="h-px flex-1 bg-border" />
          </div>

          <Button
            type="button"
            variant="outline"
            className="w-full"
            disabled={isGuestLoading || isSubmitting || cooldownSeconds > 0}
            onClick={handleGuest}
          >
            {isGuestLoading && <Loader2 className="size-4 animate-spin" />}
            Continue as guest
          </Button>
        </div>

        <p className="mt-4 text-center text-[13px] text-muted-foreground">
          {isRegister ? "Already have an account? " : "New to RelayChat? "}
          <Link
            href={isRegister ? "/login" : "/register"}
            className="font-medium text-primary-text hover:underline"
          >
            {isRegister ? "Sign in" : "Create account"}
          </Link>
        </p>
      </div>
    </div>
  );
}
