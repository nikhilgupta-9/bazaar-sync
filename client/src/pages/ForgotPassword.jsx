// pages/ForgotPassword.jsx — Theme-Adaptive Password Reset Request
import { useState, useRef } from "react";
import { Link } from "react-router-dom";
import { FiMail, FiArrowLeft, FiArrowRight, FiAlertTriangle, FiCheckCircle } from "react-icons/fi";
import { forgotPassword } from "../services/authApi";
import Logo from "../components/Logo";
import AuthBackground from "../components/AuthBackground";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function ForgotPassword() {
    const [email, setEmail] = useState("");
    const [touched, setTouched] = useState(false);
    const [submitAttempted, setSubmitAttempted] = useState(false);
    const [error, setError] = useState(null);
    const [sent, setSent] = useState(false);
    const [loading, setLoading] = useState(false);
    const emailInputRef = useRef(null);

    const emailError =
        touched || submitAttempted
            ? !email.trim()
                ? "Please enter your account email address."
                : !EMAIL_RE.test(email.trim())
                ? "Enter an email in the format you@example.com."
                : ""
            : "";

    async function handleSubmit(e) {
        e.preventDefault();
        setSubmitAttempted(true);
        setError(null);

        if (!email.trim() || !EMAIL_RE.test(email.trim())) {
            emailInputRef.current?.focus();
            return;
        }

        setLoading(true);
        try {
            await forgotPassword(email.trim());
            setSent(true);
        } catch (err) {
            setError(err.message || "Failed to send reset email");
        } finally {
            setLoading(false);
        }
    }

    return (
        <div className="relative min-h-[calc(100vh-65px)] flex items-center justify-center overflow-x-clip px-4 py-8 sm:px-6 lg:px-8">
            <AuthBackground />

            <div className="relative z-10 w-full max-w-md">
                <div className="pointer-events-none absolute -inset-2 -z-10 rounded-[36px] bg-gradient-to-tr from-emerald-500/25 via-teal-500/15 to-sky-500/25 blur-2xl opacity-75 dark:opacity-55" />

                <div className="relative overflow-hidden rounded-3xl border border-line/70 bg-surface/85 p-6 sm:p-8 shadow-[0_20px_50px_rgba(0,0,0,0.12)] backdrop-blur-2xl dark:shadow-[0_25px_60px_rgba(0,0,0,0.6)] transition-colors">
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/80 to-transparent dark:via-emerald-400/40" />

                    <div className="mb-6 flex flex-col items-center text-center">
                        <Logo size="md" />
                        <h1 id="forgot-heading" className="mt-4 text-xl sm:text-2xl font-black tracking-tight text-fg">
                            Forgot Password?
                        </h1>
                        <p className="mt-1 text-xs text-fg-muted max-w-xs leading-relaxed">
                            Enter your registered email and we&apos;ll send a secure link to reset your password.
                        </p>
                    </div>

                    {sent ? (
                        <div className="space-y-4">
                            <div
                                role="status"
                                aria-live="polite"
                                className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-4 text-xs text-fg flex items-start gap-3"
                            >
                                <FiCheckCircle className="mt-0.5 shrink-0 text-emerald-500" size={18} aria-hidden="true" />
                                <div className="leading-relaxed">
                                    <div className="font-bold text-fg">Check your inbox</div>
                                    <p className="mt-1 text-fg-muted">
                                        If an account exists for <strong className="text-fg">{email.trim()}</strong>, a password reset link is on its way. The link expires in 1 hour.
                                    </p>
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={() => {
                                    setSent(false);
                                    setTouched(false);
                                    setSubmitAttempted(false);
                                }}
                                className="min-h-[42px] w-full rounded-xl border border-line bg-surface-muted/70 py-2.5 text-xs font-bold text-fg hover:bg-surface-hover transition cursor-pointer"
                            >
                                Try another email
                            </button>
                        </div>
                    ) : (
                        <form onSubmit={handleSubmit} noValidate aria-labelledby="forgot-heading" className="space-y-4">
                            <div>
                                <label htmlFor="forgot-email" className="block text-xs font-bold text-fg mb-1.5">
                                    Email Address
                                </label>
                                <div className="relative">
                                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-subtle" aria-hidden="true">
                                        <FiMail size={15} />
                                    </span>
                                    <input
                                        ref={emailInputRef}
                                        id="forgot-email"
                                        name="email"
                                        type="email"
                                        inputMode="email"
                                        required
                                        autoComplete="username"
                                        spellCheck={false}
                                        autoCorrect="off"
                                        autoCapitalize="none"
                                        enterKeyHint="done"
                                        value={email}
                                        onChange={(e) => setEmail(e.target.value)}
                                        onBlur={() => setTouched(true)}
                                        aria-invalid={emailError ? "true" : "false"}
                                        aria-describedby={emailError ? "forgot-email-error" : undefined}
                                        placeholder="trader@domain.com"
                                        className={`w-full rounded-xl border bg-surface-muted/70 pl-10 pr-3.5 py-2.5 text-base sm:text-sm text-fg placeholder:text-fg-subtle backdrop-blur-md transition focus:bg-surface focus:outline-hidden focus:ring-2 ${
                                            emailError
                                                ? "border-rose-500/70 focus:border-rose-500 focus:ring-rose-500/20"
                                                : "border-line focus:border-emerald-500 focus:ring-emerald-500/20"
                                        }`}
                                    />
                                </div>
                                {emailError && (
                                    <p id="forgot-email-error" className="mt-1.5 text-[0.6875rem] font-medium text-rose-600 dark:text-rose-400">
                                        {emailError}
                                    </p>
                                )}
                            </div>

                            {error && (
                                <div
                                    role="alert"
                                    aria-live="polite"
                                    className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
                                >
                                    <FiAlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                                    <span>{error}</span>
                                </div>
                            )}

                            <button
                                type="submit"
                                disabled={loading}
                                className="min-h-[46px] w-full rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 py-3 text-xs font-black uppercase tracking-wider text-white shadow-lg shadow-emerald-600/25 hover:from-emerald-700 hover:to-teal-600 active:scale-[0.99] transition duration-200 disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
                            >
                                <span>{loading ? "Sending…" : "Send Reset Link"}</span>
                                {!loading && <FiArrowRight size={14} aria-hidden="true" />}
                            </button>
                        </form>
                    )}

                    <div className="mt-6 pt-4 border-t border-line/70 text-center">
                        <Link
                            to="/login"
                            className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline"
                        >
                            <FiArrowLeft size={13} aria-hidden="true" />
                            <span>Back to Sign In</span>
                        </Link>
                    </div>
                </div>
            </div>
        </div>
    );
}
