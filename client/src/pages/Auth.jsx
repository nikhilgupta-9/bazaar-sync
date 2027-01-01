// pages/Auth.jsx — Modern, Accessible & Mobile-Responsive Trader Authentication
import { useState, useEffect, useRef, useMemo } from "react";
import { Link, useNavigate, useSearchParams, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { FcGoogle } from "react-icons/fc";
import {
    FiAlertTriangle,
    FiMail,
    FiPhone,
    FiLock,
    FiUser,
    FiEye,
    FiEyeOff,
    FiCheckCircle,
    FiTrendingUp,
    FiShield,
    FiArrowRight,
} from "react-icons/fi";
import Logo from "../components/Logo";
import AuthBackground from "../components/AuthBackground";

const GOOGLE_CLIENT_ID = (
    import.meta.env.VITE_GOOGLE_CLIENT_ID ||
    "379208993355-7rpn8k1g5bg4h5k3ie5crm4dmmu11ccf.apps.googleusercontent.com"
).trim();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validatePhone(raw) {
    const trimmed = raw.trim();
    if (!trimmed) return "Please enter your phone number.";
    if (!/^[+]?[\d\s().-]+$/.test(trimmed) || trimmed.indexOf("+", 1) !== -1) {
        return "Enter a valid phone number (digits, +, spaces, or hyphens).";
    }
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) {
        return "Include country code & 7–15 digits (e.g. +91 98765 43210).";
    }
    return "";
}

function getPasswordStrength(pw) {
    if (!pw) return { score: 0, label: "", barClass: "" };
    if (pw.length < 8) return { score: 1, label: "Too short (min 8 chars)", barClass: "bg-rose-500" };
    let variety = 0;
    if (/[a-z]/.test(pw)) variety += 1;
    if (/[A-Z]/.test(pw)) variety += 1;
    if (/\d/.test(pw)) variety += 1;
    if (/[^A-Za-z0-9]/.test(pw)) variety += 1;
    if (pw.length >= 12 && variety >= 3) {
        return { score: 3, label: "Strong password", barClass: "bg-emerald-500" };
    }
    if (variety >= 2) {
        return { score: 2, label: "Good password", barClass: "bg-teal-500" };
    }
    return { score: 2, label: "Meets 8+ char minimum", barClass: "bg-amber-500" };
}

export default function Auth() {
    const [searchParams, setSearchParams] = useSearchParams();
    const location = useLocation();
    const initialMode = searchParams.get("mode") === "register" ? "register" : "login";

    const [mode, setMode] = useState(initialMode); // 'login' | 'register'
    const [name, setName] = useState("");
    const [email, setEmail] = useState("");
    const [phone, setPhone] = useState("");
    const [password, setPassword] = useState("");
    const [showPassword, setShowPassword] = useState(false);
    const [touched, setTouched] = useState({ name: false, email: false, phone: false, password: false });
    const [submitAttempted, setSubmitAttempted] = useState(false);
    const [error, setError] = useState(null);
    const [loading, setLoading] = useState(false);
    const [gisReady, setGisReady] = useState(() =>
        typeof window !== "undefined" ? Boolean(window.google?.accounts?.id) : false
    );

    const { login, register, loginWithGoogle, sessionRevokedError, setSessionRevokedError } = useAuth();
    const { isDark } = useTheme();
    const navigate = useNavigate();
    const googleBtnRef = useRef(null);
    const gisInitializedRef = useRef(false);
    const loginWithGoogleRef = useRef(loginWithGoogle);
    const navigateRef = useRef(navigate);
    const redirectToRef = useRef(redirectTo);
    const nameInputRef = useRef(null);
    const emailInputRef = useRef(null);
    const phoneInputRef = useRef(null);
    const passwordInputRef = useRef(null);

    useEffect(() => {
        loginWithGoogleRef.current = loginWithGoogle;
        navigateRef.current = navigate;
        redirectToRef.current = redirectTo;
    }, [loginWithGoogle, navigate, redirectTo]);

    const redirectTo =
        typeof location.state?.from === "string" && location.state.from.startsWith("/")
            ? location.state.from
            : "/option-chain";

    // Sync mode when query param changes externally (e.g. TopNav link)
    useEffect(() => {
        const paramMode = searchParams.get("mode") === "register" ? "register" : "login";
        setMode(paramMode);
    }, [searchParams]);

    function switchMode(nextMode) {
        setMode(nextMode);
        setError(null);
        setTouched({ name: false, email: false, phone: false, password: false });
        setSubmitAttempted(false);
        if (setSessionRevokedError) setSessionRevokedError(null);
        setSearchParams(nextMode === "register" ? { mode: "register" } : {}, { replace: true });
    }

    // Initialize Google Identity Services (GIS) once per mount
    useEffect(() => {
        let isMounted = true;

        function initGoogle() {
            if (!window.google?.accounts?.id || !isMounted) return;
            if (!GOOGLE_CLIENT_ID) {
                setError("Google Sign-In is not configured. Please sign in with email.");
                return;
            }
            if (!gisInitializedRef.current) {
                window.google.accounts.id.initialize({
                    client_id: GOOGLE_CLIENT_ID,
                    callback: async (response) => {
                        if (!isMounted) return;
                        if (!response?.credential) {
                            setError("Google did not return a sign-in credential. Please try again.");
                            return;
                        }
                        setError(null);
                        setLoading(true);
                        try {
                            await loginWithGoogleRef.current(response.credential);
                            navigateRef.current(redirectToRef.current, { replace: true });
                        } catch (err) {
                            if (isMounted) {
                                setError(err.message || "Google authentication failed");
                            }
                        } finally {
                            if (isMounted) setLoading(false);
                        }
                    },
                    auto_select: false,
                });
                gisInitializedRef.current = true;
            }
            setGisReady(true);
        }

        if (window.google?.accounts?.id) {
            initGoogle();
            return () => {
                isMounted = false;
            };
        }

        const interval = setInterval(() => {
            if (window.google?.accounts?.id) {
                clearInterval(interval);
                initGoogle();
            }
        }, 300);
        return () => {
            isMounted = false;
            clearInterval(interval);
        };
    }, []);

    // Render/re-style the official Google button when theme or tab changes
    useEffect(() => {
        if (!gisReady || !window.google?.accounts?.id || !googleBtnRef.current) return;
        const containerW = googleBtnRef.current.clientWidth || 320;
        const btnWidth = Math.min(360, Math.max(220, containerW));
        googleBtnRef.current.innerHTML = "";
        window.google.accounts.id.renderButton(googleBtnRef.current, {
            theme: isDark ? "filled_black" : "outline",
            size: "large",
            width: btnWidth,
            text: mode === "login" ? "signin_with" : "signup_with",
            shape: "rectangular",
            logo_alignment: "left",
        });
    }, [gisReady, isDark, mode]);

    async function handleCustomGoogleClick() {
        if (loading) return;
        setError(null);

        if (!GOOGLE_CLIENT_ID) {
            setError("Google Sign-In is not configured. Please sign in with email.");
            return;
        }

        if (window.google?.accounts?.oauth2) {
            const tokenClient = window.google.accounts.oauth2.initTokenClient({
                client_id: GOOGLE_CLIENT_ID,
                scope: "email profile openid",
                callback: async (tokenResponse) => {
                    if (tokenResponse?.error) {
                        if (tokenResponse.error === "access_denied") {
                            setError("Google denied access for this account. If the app is in Testing mode, ask the admin to publish the OAuth app or add your email as a Test user.");
                        } else {
                            setError(`Google sign-in failed (${tokenResponse.error}). Please try again.`);
                        }
                        return;
                    }
                    if (!tokenResponse?.access_token) {
                        setError("Google did not return an access token. Please try again.");
                        return;
                    }
                    setLoading(true);
                    try {
                        await loginWithGoogle(null, tokenResponse.access_token);
                        navigate(redirectTo, { replace: true });
                    } catch (err) {
                        setError(err.message || "Google authentication failed");
                    } finally {
                        setLoading(false);
                    }
                },
                error_callback: (err) => {
                    const code = err?.type || err?.error || "";
                    if (code === "popup_closed") {
                        setError("Google sign-in popup was closed before completing login.");
                    } else if (code === "popup_failed_to_open") {
                        setError("Popup was blocked by your browser. Please allow popups and try again.");
                    } else {
                        setError("Google sign-in could not be opened. Please check browser settings or try email login.");
                    }
                    setLoading(false);
                },
            });
            tokenClient.requestAccessToken();
        } else if (window.google?.accounts?.id) {
            window.google.accounts.id.prompt();
        } else {
            setError("Google Sign-In is still loading. Please try again in a moment.");
        }
    }

    const fieldErrors = useMemo(() => {
        const errs = { name: "", email: "", phone: "", password: "" };
        if (mode === "register" && (touched.name || submitAttempted)) {
            if (!name.trim()) errs.name = "Please enter your full name.";
        }
        if (touched.email || submitAttempted) {
            if (!email.trim()) errs.email = "Please enter your email address.";
            else if (!EMAIL_RE.test(email.trim())) errs.email = "Enter an email in the format you@example.com.";
        }
        if (mode === "register" && (touched.phone || submitAttempted)) {
            errs.phone = validatePhone(phone);
        }
        if (touched.password || submitAttempted) {
            if (!password) errs.password = "Please enter your password.";
            else if (password.length < 8) errs.password = "Password must be at least 8 characters.";
        }
        return errs;
    }, [mode, name, email, phone, password, touched, submitAttempted]);

    const strength = useMemo(
        () => (mode === "register" ? getPasswordStrength(password) : null),
        [mode, password]
    );

    async function handleSubmit(e) {
        e.preventDefault();
        setSubmitAttempted(true);
        setError(null);

        const missingName = mode === "register" && !name.trim();
        const badEmail = !email.trim() || !EMAIL_RE.test(email.trim());
        const badPhone = mode === "register" && Boolean(validatePhone(phone));
        const badPassword = !password || password.length < 8;

        if (missingName) {
            nameInputRef.current?.focus();
            return;
        }
        if (badEmail) {
            emailInputRef.current?.focus();
            return;
        }
        if (badPhone) {
            phoneInputRef.current?.focus();
            return;
        }
        if (badPassword) {
            passwordInputRef.current?.focus();
            return;
        }

        setLoading(true);
        try {
            if (mode === "login") {
                await login(email.trim(), password);
            } else {
                await register(name.trim(), email.trim(), password, phone.trim());
            }
            navigate(redirectTo, { replace: true });
        } catch (err) {
            setError(err.message || "Authentication failed. Please check your details.");
        } finally {
            setLoading(false);
        }
    }

    const inputBaseClass =
        "w-full rounded-xl border bg-surface-muted/70 pl-10 py-2.5 text-base sm:text-sm text-fg placeholder:text-fg-subtle backdrop-blur-md transition focus:bg-surface focus:outline-hidden focus:ring-2";

    const getFieldBorderClass = (hasErr) =>
        hasErr
            ? "border-rose-500/70 focus:border-rose-500 focus:ring-rose-500/20"
            : "border-line focus:border-emerald-500 focus:ring-emerald-500/20";

    return (
        <div className="relative min-h-[calc(100vh-65px)] flex items-center justify-center overflow-x-clip px-4 py-8 sm:px-6 lg:px-8">
            <AuthBackground />

            {/* Main Auth Container */}
            <div className="relative z-10 w-full max-w-md">
                {/* Ambient Diffused Back-Glow */}
                <div className="pointer-events-none absolute -inset-2 -z-10 rounded-[36px] bg-gradient-to-tr from-emerald-500/25 via-teal-500/15 to-sky-500/25 blur-2xl opacity-75 dark:opacity-55" />

                {/* Theme-Adaptive Glassmorphic Card */}
                <div className="relative overflow-hidden rounded-3xl border border-line/70 bg-surface/85 p-6 sm:p-8 shadow-[0_20px_50px_rgba(0,0,0,0.12)] backdrop-blur-2xl dark:shadow-[0_25px_60px_rgba(0,0,0,0.6)] transition-colors">
                    {/* Top Specular Shine */}
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/80 to-transparent dark:via-emerald-400/40" />

                    {/* Header */}
                    <div className="mb-6 flex flex-col items-center text-center">
                        <Logo size="md" />
                        <h1 id="auth-heading" className="mt-4 text-xl sm:text-2xl font-black tracking-tight text-fg">
                            {mode === "login" ? "Welcome Back, Trader" : "Create Trader Account"}
                        </h1>
                        <p className="mt-1 text-xs text-fg-muted max-w-xs leading-relaxed">
                            {mode === "login"
                                ? "Access live option chains, strategy backtests, and your paper trading terminal."
                                : "Start backtesting, building payoffs, and paper trading NSE & crypto markets."}
                        </p>
                    </div>

                    {/* Mode Toggle Tabs */}
                    <div
                        role="tablist"
                        aria-label="Authentication mode"
                        className="mb-6 grid grid-cols-2 gap-1 rounded-2xl bg-surface-muted/80 p-1 border border-line/60"
                    >
                        <button
                            type="button"
                            role="tab"
                            aria-selected={mode === "login"}
                            onClick={() => switchMode("login")}
                            className={`rounded-xl py-2.5 text-xs font-bold transition duration-200 cursor-pointer ${
                                mode === "login"
                                    ? "bg-surface text-emerald-600 dark:text-emerald-400 shadow-xs border border-line/70"
                                    : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            Sign In
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={mode === "register"}
                            onClick={() => switchMode("register")}
                            className={`rounded-xl py-2.5 text-xs font-bold transition duration-200 cursor-pointer ${
                                mode === "register"
                                    ? "bg-surface text-emerald-600 dark:text-emerald-400 shadow-xs border border-line/70"
                                    : "text-fg-muted hover:text-fg"
                            }`}
                        >
                            Create Account
                        </button>
                    </div>

                    {/* Session Revocation Alert Banner */}
                    {sessionRevokedError && (
                        <div
                            role="alert"
                            className="mb-4 flex items-start gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-500/12 p-3.5 text-xs text-amber-900 dark:text-amber-200"
                        >
                            <FiAlertTriangle className="mt-0.5 shrink-0 text-sm text-amber-600 dark:text-amber-400" aria-hidden="true" />
                            <div>
                                <div className="font-bold">Session Terminated</div>
                                <div className="text-[0.6875rem] text-amber-800 dark:text-amber-300/90 leading-relaxed mt-0.5">
                                    {sessionRevokedError}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Google Sign-In */}
                    <div className="mb-4">
                        <div className="flex w-full justify-center">
                            <div
                                ref={googleBtnRef}
                                className="w-full flex justify-center [&>div]:!w-full [&>div]:!flex [&>div]:!justify-center"
                                style={{ minHeight: "42px" }}
                            >
                                {!gisReady && (
                                    <button
                                        type="button"
                                        onClick={handleCustomGoogleClick}
                                        disabled={loading}
                                        className="flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-xl border border-line bg-surface-muted/70 px-4 py-2.5 text-xs font-bold text-fg shadow-xs transition hover:bg-surface-hover active:scale-[0.99] disabled:opacity-50 cursor-pointer"
                                    >
                                        <FcGoogle size={18} aria-hidden="true" />
                                        <span>{mode === "login" ? "Continue with Google" : "Sign up with Google"}</span>
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Divider */}
                    <div className="mb-5 flex items-center gap-3" aria-hidden="true">
                        <div className="h-px flex-1 bg-line" />
                        <span className="text-[0.625rem] font-bold text-fg-subtle uppercase tracking-wider">
                            or with email
                        </span>
                        <div className="h-px flex-1 bg-line" />
                    </div>

                    {/* Email/Password Form */}
                    <form
                        key={mode}
                        onSubmit={handleSubmit}
                        noValidate
                        aria-labelledby="auth-heading"
                        className="space-y-4"
                    >
                        {mode === "register" && (
                            <div>
                                <label htmlFor="auth-name" className="block text-xs font-bold text-fg mb-1.5">
                                    Full Name
                                </label>
                                <div className="relative">
                                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-subtle" aria-hidden="true">
                                        <FiUser size={15} />
                                    </span>
                                    <input
                                        ref={nameInputRef}
                                        id="auth-name"
                                        name="name"
                                        type="text"
                                        required
                                        autoComplete="name"
                                        enterKeyHint="next"
                                        value={name}
                                        onChange={(e) => setName(e.target.value)}
                                        onBlur={() => setTouched((t) => ({ ...t, name: true }))}
                                        aria-invalid={fieldErrors.name ? "true" : "false"}
                                        aria-describedby={fieldErrors.name ? "auth-name-error" : undefined}
                                        placeholder="e.g. Rahul Sharma"
                                        className={`${inputBaseClass} pr-3.5 ${getFieldBorderClass(Boolean(fieldErrors.name))}`}
                                    />
                                </div>
                                {fieldErrors.name && (
                                    <p id="auth-name-error" className="mt-1.5 text-[0.6875rem] font-medium text-rose-600 dark:text-rose-400">
                                        {fieldErrors.name}
                                    </p>
                                )}
                            </div>
                        )}

                        <div>
                            <label htmlFor="auth-email" className="block text-xs font-bold text-fg mb-1.5">
                                Email Address
                            </label>
                            <div className="relative">
                                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-subtle" aria-hidden="true">
                                    <FiMail size={15} />
                                </span>
                                <input
                                    ref={emailInputRef}
                                    id="auth-email"
                                    name="email"
                                    type="email"
                                    inputMode="email"
                                    required
                                    autoComplete="username"
                                    spellCheck={false}
                                    autoCorrect="off"
                                    autoCapitalize="none"
                                    enterKeyHint="next"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    onBlur={() => setTouched((t) => ({ ...t, email: true }))}
                                    aria-invalid={fieldErrors.email ? "true" : "false"}
                                    aria-describedby={fieldErrors.email ? "auth-email-error" : undefined}
                                    placeholder="trader@domain.com"
                                    className={`${inputBaseClass} pr-3.5 ${getFieldBorderClass(Boolean(fieldErrors.email))}`}
                                />
                            </div>
                            {fieldErrors.email && (
                                <p id="auth-email-error" className="mt-1.5 text-[0.6875rem] font-medium text-rose-600 dark:text-rose-400">
                                    {fieldErrors.email}
                                </p>
                            )}
                        </div>

                        {mode === "register" && (
                            <div>
                                <div className="mb-1.5 flex items-center justify-between gap-2">
                                    <label htmlFor="auth-phone" className="block text-xs font-bold text-fg">
                                        Phone Number
                                    </label>
                                    <span id="auth-phone-hint" className="text-[0.6875rem] text-fg-subtle">
                                        With country code
                                    </span>
                                </div>
                                <div className="relative">
                                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-subtle" aria-hidden="true">
                                        <FiPhone size={15} />
                                    </span>
                                    <input
                                        ref={phoneInputRef}
                                        id="auth-phone"
                                        name="phone"
                                        type="tel"
                                        inputMode="tel"
                                        required
                                        autoComplete="tel"
                                        enterKeyHint="next"
                                        value={phone}
                                        onChange={(e) => setPhone(e.target.value)}
                                        onBlur={() => setTouched((t) => ({ ...t, phone: true }))}
                                        aria-invalid={fieldErrors.phone ? "true" : "false"}
                                        aria-describedby={
                                            ["auth-phone-hint", fieldErrors.phone ? "auth-phone-error" : null]
                                                .filter(Boolean)
                                                .join(" ")
                                        }
                                        placeholder="+91 98765 43210 (or +1, +44…)"
                                        className={`${inputBaseClass} pr-3.5 ${getFieldBorderClass(Boolean(fieldErrors.phone))}`}
                                    />
                                </div>
                                {fieldErrors.phone && (
                                    <p id="auth-phone-error" className="mt-1.5 text-[0.6875rem] font-medium text-rose-600 dark:text-rose-400">
                                        {fieldErrors.phone}
                                    </p>
                                )}
                            </div>
                        )}

                        <div>
                            <div className="mb-1.5 flex items-center justify-between gap-2">
                                <label htmlFor="auth-password" className="block text-xs font-bold text-fg">
                                    Password
                                </label>
                                {mode === "login" ? (
                                    <Link
                                        to="/forgot-password"
                                        className="text-[0.6875rem] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
                                    >
                                        Forgot Password?
                                    </Link>
                                ) : (
                                    <span id="auth-password-hint" className="text-[0.6875rem] text-fg-subtle">
                                        Min. 8 characters
                                    </span>
                                )}
                            </div>
                            <div className="relative">
                                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-subtle" aria-hidden="true">
                                    <FiLock size={15} />
                                </span>
                                <input
                                    ref={passwordInputRef}
                                    id="auth-password"
                                    name="password"
                                    type={showPassword ? "text" : "password"}
                                    required
                                    minLength={8}
                                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                                    enterKeyHint="done"
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    onBlur={() => setTouched((t) => ({ ...t, password: true }))}
                                    aria-invalid={fieldErrors.password ? "true" : "false"}
                                    aria-describedby={
                                        [
                                            mode === "register" ? "auth-password-hint" : null,
                                            fieldErrors.password ? "auth-password-error" : null,
                                        ]
                                            .filter(Boolean)
                                            .join(" ") || undefined
                                    }
                                    placeholder={mode === "login" ? "Enter your password" : "At least 8 characters"}
                                    className={`${inputBaseClass} pr-11 ${getFieldBorderClass(Boolean(fieldErrors.password))}`}
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPassword((prev) => !prev)}
                                    aria-label={showPassword ? "Hide password" : "Show password"}
                                    aria-pressed={showPassword}
                                    className="absolute right-1 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-lg text-fg-subtle hover:text-fg transition cursor-pointer"
                                >
                                    {showPassword ? <FiEyeOff size={16} aria-hidden="true" /> : <FiEye size={16} aria-hidden="true" />}
                                </button>
                            </div>

                            {mode === "register" && password.length > 0 && strength && (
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
                                <p id="auth-password-error" className="mt-1.5 text-[0.6875rem] font-medium text-rose-600 dark:text-rose-400">
                                    {fieldErrors.password}
                                </p>
                            )}
                        </div>

                        {/* Server Error Alert */}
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

                        {/* Submit Button */}
                        <button
                            type="submit"
                            disabled={loading}
                            className="min-h-[46px] w-full rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 py-3 text-xs font-black uppercase tracking-wider text-white shadow-lg shadow-emerald-600/25 hover:from-emerald-700 hover:to-teal-600 active:scale-[0.99] transition duration-200 disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
                        >
                            <span>
                                {loading
                                    ? "Please wait…"
                                    : mode === "login"
                                    ? "Sign In to Terminal"
                                    : "Create Free Account"}
                            </span>
                            {!loading && <FiArrowRight size={14} aria-hidden="true" />}
                        </button>
                    </form>

                    {/* Footer Switch */}
                    <div className="mt-6 pt-4 border-t border-line/70 text-center">
                        <p className="text-xs text-fg-muted">
                            {mode === "login" ? "Don't have an account yet?" : "Already registered with BazaarSync?"}{" "}
                            <button
                                type="button"
                                onClick={() => switchMode(mode === "login" ? "register" : "login")}
                                className="font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                            >
                                {mode === "login" ? "Create Free Account" : "Sign In Here"}
                            </button>
                        </p>
                    </div>
                </div>

                {/* Responsive Highlights Badges Under Card */}
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-[0.6875rem] font-semibold text-fg-muted">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-surface/75 backdrop-blur-md border border-line/70 px-3 py-1.5 shadow-xs whitespace-nowrap">
                        <FiCheckCircle className="text-emerald-500 shrink-0" size={13} aria-hidden="true" />
                        Live Option Greeks
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-surface/75 backdrop-blur-md border border-line/70 px-3 py-1.5 shadow-xs whitespace-nowrap">
                        <FiTrendingUp className="text-emerald-500 shrink-0" size={13} aria-hidden="true" />
                        NSE &amp; Crypto Paper Trade
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-surface/75 backdrop-blur-md border border-line/70 px-3 py-1.5 shadow-xs whitespace-nowrap">
                        <FiShield className="text-emerald-500 shrink-0" size={13} aria-hidden="true" />
                        Encrypted Session
                    </span>
                </div>
            </div>
        </div>
    );
}
