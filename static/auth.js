
(async () => {

    const $ = id => document.getElementById(id);

    const isDashboard =
        document.body.dataset.page === "dashboard";

    const loginBtn = $("loginBtn");
    const userButton = $("userButton");
    const dashboardLink = $("dashboardLink");
    const status = $("authStatus");
    const content = $("dashboardContent");

    const workspaceButtons = document.querySelectorAll(
        "[data-workspace-entry]"
    );

    const home =
        new URL("/", location.origin).href;

    const dashboard =
        new URL("/dashboard.html", location.origin).href;

    let mounted = false;
    let converterStarted = false;


    // Authentication status

    function message(text) {

        if (!status) return;

        status.textContent = text;
        status.hidden = !text;

    }


    // Load JavaScript files

    function loadScript(src, publishableKey) {

        return new Promise((resolve, reject) => {

            const script = document.createElement("script");

            script.src = src;

            if (publishableKey) {

                script.setAttribute(
                    "data-clerk-publishable-key",
                    publishableKey
                );

            }

            script.crossOrigin = "anonymous";

            script.onload = resolve;

            script.onerror = () => {

                script.remove();

                reject(
                    new Error("Could not load " + src)
                );

            };

            document.head.appendChild(script);

        });

    }


    // Start currency tools only after authentication

    async function startConverter() {

        if (!isDashboard || converterStarted) {
            return;
        }

        converterStarted = true;

        const converterStatus = $("converterStatus");

        try {

            await loadScript("/script.js");

            console.info("Converter script loaded");

        } catch (error) {

            converterStarted = false;

            console.error(
                "Converter initialization error:",
                error
            );

            if (converterStatus) {

                converterStatus.textContent =
                    "Currency tools could not load. Please refresh.";

                converterStatus.hidden = false;

            }

        }

    }


    try {

        const key = window.CURRENCYFLOW_CLERK_KEY;

        if (
            typeof key !== "string" ||
            !/^pk_(test|live)_[A-Za-z0-9_+/=-]+$/.test(key)
        ) {

            throw new Error(
                "Clerk publishable key is missing"
            );

        }


        // Decode Clerk frontend domain

        const decoded = atob(

            key.split("_")
                .slice(2)
                .join("_")
                .replace(/-/g, "+")
                .replace(/_/g, "/")

        );

        if (!decoded.endsWith("$")) {

            throw new Error(
                "Invalid Clerk publishable key"
            );

        }

        const domain = decoded.slice(0, -1);

        if (
            !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]+$/i
                .test(domain)
        ) {

            throw new Error("Invalid Clerk domain");

        }


        // Load Clerk SDK

        await loadScript(

            `https://${domain}/npm/@clerk/ui@1/dist/ui.browser.js`

        );

        await loadScript(

            `https://${domain}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`,

            key

        );


        const clerk = window.Clerk;

        if (!clerk) {

            throw new Error("Clerk SDK unavailable");

        }


        // Initialize authentication

        await clerk.load({

            ui: {
                ClerkUI: window.__internal_ClerkUICtor
            },

            signInForceRedirectUrl: dashboard,

            signUpForceRedirectUrl: dashboard,

            afterSignOutUrl: home

        });


        // Sign in or open workspace

        function openWorkspace() {

            if (clerk.isSignedIn && clerk.user) {

                location.assign(dashboard);

            } else {

                clerk.openSignIn({

                    forceRedirectUrl: dashboard,

                    signUpForceRedirectUrl: dashboard

                });

            }

        }


        // Render authentication state

        function render() {

            const signedIn = Boolean(
                clerk.isSignedIn && clerk.user
            );


            // Prevent guest dashboard access

            if (isDashboard && !signedIn) {

                if (content) {

                    content.hidden = true;

                }

                location.replace(home);

                return;

            }


            // Landing page buttons

            if (loginBtn) {

                loginBtn.disabled = false;
                loginBtn.hidden = signedIn;

            }

            if (dashboardLink) {

                dashboardLink.hidden = !signedIn;

            }

            workspaceButtons.forEach(button => {

                button.disabled = false;

                button.textContent = signedIn

                    ? "Open Dashboard ↗"

                    : "Get Started ↗";

            });


            // User profile avatar

            if (userButton) {

                if (signedIn && !mounted) {

                    userButton.hidden = false;

                    clerk.mountUserButton(userButton);

                    mounted = true;

                } else if (!signedIn && mounted) {

                    clerk.unmountUserButton(userButton);

                    mounted = false;

                    userButton.hidden = true;

                }

            }


            // Authenticated dashboard

            if (isDashboard && signedIn) {

                const name =

                    clerk.user.firstName ||

                    clerk.user.username ||

                    "";

                const welcome = $("welcomeName");

                const email = $("accountEmail");

                if (welcome) {

                    welcome.textContent = name

                        ? `Welcome back, ${name}.`

                        : "Welcome back.";

                }

                if (email) {

                    email.textContent =

                        clerk.user.primaryEmailAddress
                            ?.emailAddress || "";

                }

                if (content) {

                    content.hidden = false;

                }


                // Load converter only on the dashboard

                startConverter();

            }

            message("");

        }


        // Login and Get Started buttons

        loginBtn?.addEventListener(

            "click",

            openWorkspace

        );

        workspaceButtons.forEach(button => {

            button.addEventListener(

                "click",

                openWorkspace

            );

        });


        // Clerk profile management

        $("profileBtn")?.addEventListener(

            "click",

            () => clerk.openUserProfile()

        );


        // Sign out

        $("logoutBtn")?.addEventListener(

            "click",

            async () => {

                try {

                    await clerk.signOut({

                        redirectUrl: home

                    });

                    location.replace(home);

                } catch (error) {

                    console.error(error);

                    message(
                        "Sign out failed. Please try again."
                    );

                }

            }

        );


        // Observe authentication changes

        clerk.addListener(render);

        render();

        console.info(
            "Clerk connected successfully"
        );


    } catch (error) {

        console.error(

            "Authentication error:",

            error

        );

        if (loginBtn) {
            loginBtn.disabled = true;
        }

        if (content) {
            content.hidden = true;
        }

        workspaceButtons.forEach(button => {

            button.disabled = true;

        });

        message(

            "Authentication could not load. " +
            "Check your Clerk configuration."

        );

    }

})();
