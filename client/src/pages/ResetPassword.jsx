// pages/ResetPassword.jsx — Theme-Adaptive Password Reset Completion
import { useState, useRef, useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { FiLock, FiEye, FiEyeOff, FiArrowLeft, FiArrowRight, FiAlertTriangle, FiCheckCircle } from "react-icons/fi";
import { resetPassword } from "../services/authApi";
import Logo from "../components/Logo";
import AuthBackground from "../components/AuthBackground";

function getStrength(pw) {
    if (!pw) return { score: 0, label: "", barClass: "" };
    if (pw.length < 8) return { score: 1, label: "Too short (min 8 chars)", barClass: "bg-rose-500" };
    let variety = 0;
    if (/[a-z]/.test(pw)) variety += 1;
    if (/[A-Z]/.test(pw)) variety += 1;
    if (/\d/.test(pw)) variety += 1;
    if (/[^A-Za-z0-9]/.test(pw)) variety += 1;
    if (pw.length >= 12 && variety >= 3) return { score: 3, label: "Strong password", barClass: "bg-emerald-500" };
    if (variety >= 2) return { score: 2, label: "Good password", barClass: "bg-teal-500" };
    return { score: 2, label: "Meets 8+ char minimum", barClass: "bg-amber-500" };
}

export default function ResetPassword() {
    const [searchParams] = useSearchParams();
    const token = searchParams.get("token");
    const [password, setPassword] = useState("");
    const [confirm, setConfirm] = useState("");
    const [showPassword, setShowPassword] = useState(false);
    const [showConfirm, setShowConfirm] = useState(false);
    const [touched, setTouched] = useState({ password: false, confirm: false });
    const [submitAttempted, setSubmitAttempted] = useState(false);
    const [error, setError] = useState(null);
    const [done, setDone] = useState(false);
    const [loading, setLoading] = useState(false);

    const navigate = useNavigate();
    const passwordRef = useRef(null);
    const confirmRef = useRef(null);

    const strength = useMemo(() => getStrength(password), [password]);

    const fieldErrors = useMemo(() => {
        const errs = { password: "", confirm: "" };
        if (touched.password || submitAttempted) {
            if (!password) errs.password = "Please enter a new password.";
            else if (password.length < 8) errs.password = "Password must be at least 8 characters.";
        }
        if (touched.confirm || submitAttempted) {
            if (!confirm) errs.confirm = "Please confirm your new password.";
            else if (confirm !== password) errs.confirm = "Passwords do not match.";
        }
        return errs;
    }, [password, confirm, touched, submitAttempted]);

    async function handleSubmit(e) {
        e.preventDefault();
        setSubmitAttempted(true);
        setError(null);

        if (!password || password.length < 8) {
            passwordRef.current?.focus();
            return;
        }
        if (confirm !== password) {
            confirmRef.current?.focus();
            return;
        }

        setLoading(true);
        try {
            await resetPassword(token, password);
            setDone(true);
        } catch (err) {
            setError(err.message || "Reset failed. Your link may have expired.");
        } finally {
            setLoading(false);
        }
    }

    const inputBaseClass =
        "w-full rounded-xl border bg-surface-muted/70 pl-10 pr-11 py-2.5 text-base sm:text-sm text-fg placeholder:text-fg-subtle backdrop-blur-md transition focus:bg-surface focus:outline-hidden focus:ring-2";

    const getFieldBorderClass = (hasErr) =>
        hasErr
            ? "border-rose-500/70 focus:border-rose-500 focus:ring-rose-500/20"
            : "border-line focus:border-emerald-500 focus:ring-emerald-500/20";

    return (
        <div className="relative min-h-[calc(100vh-65px)] flex items-center justify-center overflow-x-clip px-4 py-8 sm:px-6 lg:px-8">
            <AuthBackground />

            <div className="relative z-10 w-full max-w-md">
                <div className="pointer-events-none absolute -inset-2 -z-10 rounded-[36px] bg-gradient-to-tr from-emerald-500/25 via-teal-500/15 to-sky-500/25 blur-2xl opacity-75 dark:opacity-55" />

                <div className="relative overflow-hidden rounded-3xl border border-line/70 bg-surface/85 p-6 sm:p-8 shadow-[0_20px_50px_rgba(0,0,0,0.12)] backdrop-blur-2xl dark:shadow-[0_25px_60px_rgba(0,0,0,0.6)] transition-colors">
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/80 to-transparent dark:via-emerald-400/40" />

                    <div className="mb-6 flex flex-col items-center text-center">
                        <Logo size="md" />
                        <h1 id="reset-heading" className="mt-4 text-xl sm:text-2xl font-black tracking-tight text-fg">
                            Set a New Password
                        </h1>
                        <p className="mt-1 text-xs text-fg-muted max-w-xs leading-relaxed">
                            Choose a strong password to protect your trading terminal.
                        </p>
                    </div>

                    {!token ? (
                        <div className="space-y-4">
                            <div
                                role="alert"
                                className="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2.5"
                            >
                                <FiAlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                                <div>
                                    <div className="font-bold">Invalid or missing reset link</div>
                                    <p className="mt-0.5 leading-relaxed">
                                        This password reset link is incomplete or expired. Please request a fresh reset email.
                                    </p>
                                </div>
                            </div>
                            <Link
                                to="/forgot-password"
                                className="min-h-[46px] w-full rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 py-3 text-xs font-black uppercase tracking-wider text-white shadow-lg shadow-emerald-600/25 hover:from-emerald-700 hover:to-teal-600 transition flex items-center justify-center gap-2"
                            >
                                <span>Request New Reset Link</span>
                                <FiArrowRight size={14} aria-hidden="true" />
                            </Link>
                        </div>
                    ) : done ? (
                        <div className="space-y-4">
                            <div
                                role="status"
                                aria-live="polite"
                                className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-4 text-xs text-fg flex items-start gap-3"
                            >
                                <FiCheckCircle className="mt-0.5 shrink-0 text-emerald-500" size={18} aria-hidden="true" />
                                <div>
                                    <div className="font-bold text-fg">Password updated</div>
                                    <p className="mt-1 text-fg-muted">
                                        Your password has been reset successfully. You can now sign in with your new credentials.
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => navigate("/login")}
                                className="min-h-[46px] w-full rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 py-3 text-xs font-black uppercase tracking-wider text-white shadow-lg shadow-emerald-600/25 hover:from-emerald-700 hover:to-teal-600 transition cursor-pointer flex items-center justify-center gap-2"
                            >
                                <span>Continue to Sign In</span>
                                <FiArrowRight size={14} aria-hidden="true" />
                            </button>
                        </div>
                    ) : (
                        <form onSubmit={handleSubmit} noValidate aria-labelledby="reset-heading" className="space-y-4">
                            <div>
                                <div className="mb-1.5 flex items-center justify-between gap-2">
                                    <label htmlFor="reset-password" className="block text-xs font-bold text-fg">
                                        New Password
                                    </label>
                                    <span id="reset-password-hint" className="text-[0.6875rem] text-fg-subtle">
                                        Min. 8 characters
                                    </span>
                                </div>
                                <div className="relative">
                                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-subtle" aria-hidden="true">
                                        <FiLock size={15} />
                                    </span>
                                    <input
                                        ref={passwordRef}
                                        id="reset-password"
                                        name="password"
                                        type={showPassword ? "text" : "password"}
                                        required
                                        minLength={8}
                                        autoComplete="new-password"
                                        enterKeyHint="next"
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                        onBlur={() => setTouched((t) => ({ ...t, password: true }))}
                                        aria-invalid={fieldErrors.password ? "true" : "false"}
                                        aria-describedby={
                                            ["reset-password-hint", fieldErrors.password ? "reset-password-error" : null]
                                                .filter(Boolean)
                                                .join(" ")
                                        }
                                        placeholder="At least 8 characters"
                                        className={`${inputBaseClass} ${getFieldBorderClass(Boolean(fieldErrors.password))}`}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowPassword((p) => !p)}
                                        aria-label={showPassword ? "Hide new password" : "Show new password"}
                                        aria-pressed={showPassword}
                                        className="absolute right-1 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-lg text-fg-subtle hover:text-fg transition cursor-pointer"
                                    >
                                        {showPassword ? <FiEyeOff size={16} aria-hidden="true" /> : <FiEye size={16} aria-hidden="true" />}
                                    </button>
                                </div>
                                {password.length > 0 && (
                                    <div className="mt-2 flex items-center gap-2" aria-live="polite">
                                        <div className="grid flex-1 grid-cols-3 gap-1">
                                            {[1, 2, 3].map((step) => (
                                                <span
                                                    key={step}
                                                    className={`h-1 rounded-full transition-colors ${
                                                        strength.score >= step ? strength.barClass : "bg-line"
                                                    }`}
                                                />
                                            ))}
                                        </div>
                                        <span className="text-[0.6875rem] font-medium text-fg-muted whitespace-nowrap">
                                            {strength.label}
                                        </span>
                                    </div>
                                )}
                                {fieldErrors.password && (
                                    <p id="reset-password-error" className="mt-1.5 text-[0.6875rem] font-medium text-rose-600 dark:text-rose-400">
                                        {fieldErrors.password}
                                    </p>
                                )}
                            </div>

                            <div>
                                <label htmlFor="reset-confirm" className="block text-xs font-bold text-fg mb-1.5">
                                    Confirm Password
                                </label>
                                <div className="relative">
                                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-subtle" aria-hidden="true">
                                        <FiLock size={15} />
                                    </span>
                                    <input
                                        ref={confirmRef}
                                        id="reset-confirm"
                                        name="confirmPassword"
                                        type={showConfirm ? "text" : "password"}
                                        required
                                        minLength={8}
                                        autoComplete="new-password"
                                        enterKeyHint="done"
                                        value={confirm}
                                        onChange={(e) => setConfirm(e.target.value)}
                                        onBlur={() => setTouched((t) => ({ ...t, confirm: true }))}
                                        aria-invalid={fieldErrors.confirm ? "true" : "false"}
                                        aria-describedby={fieldErrors.confirm ? "reset-confirm-error" : undefined}
                                        placeholder="Re-enter new password"
                                        className={`${inputBaseClass} ${getFieldBorderClass(Boolean(fieldErrors.confirm))}`}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowConfirm((p) => !p)}
                                        aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}
                                        aria-pressed={showConfirm}
                                        className="absolute right-1 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-lg text-fg-subtle hover:text-fg transition cursor-pointer"
                                    >
                                        {showConfirm ? <FiEyeOff size={16} aria-hidden="true" /> : <FiEye size={16} aria-hidden="true" />}
                                    </button>
                                </div>
                                {fieldErrors.confirm && (
                                    <p id="reset-confirm-error" className="mt-1.5 text-[0.6875rem] font-medium text-rose-600 dark:text-rose-400">
                                        {fieldErrors.confirm}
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
                                <span>{loading ? "Saving…" : "Save New Password"}</span>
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
