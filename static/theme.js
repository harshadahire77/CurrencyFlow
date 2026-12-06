
(() => {

    const root = document.documentElement;

    const storageKey = "currencyflow-theme";

    const sunIcon = `
        <svg xmlns="http://www.w3.org/2000/svg"
             viewBox="0 0 24 24"
             width="19"
             height="19"
             fill="none"
             stroke="currentColor"
             stroke-width="1.8"
             stroke-linecap="round"
             stroke-linejoin="round">

            <circle cx="12" cy="12" r="4"/>

            <path d="M12 2v2"/>
            <path d="M12 20v2"/>
            <path d="m4.93 4.93 1.42 1.42"/>
            <path d="m17.65 17.65 1.42 1.42"/>
            <path d="M2 12h2"/>
            <path d="M20 12h2"/>
            <path d="m4.93 19.07 1.42-1.42"/>
            <path d="m17.65 6.35 1.42-1.42"/>

        </svg>
    `;

    const moonIcon = `
        <svg xmlns="http://www.w3.org/2000/svg"
             viewBox="0 0 24 24"
             width="19"
             height="19"
             fill="none"
             stroke="currentColor"
             stroke-width="1.8"
             stroke-linecap="round"
             stroke-linejoin="round">

            <path d="M20.9 13.35
                     A9 9 0 0 1 10.65 3.1
                     A9 9 0 1 0 20.9 13.35Z"/>

        </svg>
    `;

    let savedTheme = null;

    try {

        savedTheme = localStorage.getItem(storageKey);

    } catch (_) {}

    root.dataset.theme =
        savedTheme === "dark" ? "dark" : "light";


    document.addEventListener("DOMContentLoaded", () => {

        const button = document.getElementById("themeToggle");

        if (!button) return;


        function updateIcon() {

            const dark =
                root.dataset.theme === "dark";

            button.innerHTML =
                dark ? moonIcon : sunIcon;

            button.title =
                dark ? "Light mode" : "Dark mode";

            button.setAttribute(
                "aria-label",
                dark
                    ? "Switch to light mode"
                    : "Switch to dark mode"
            );

        }


        button.addEventListener("click", () => {

            const nextTheme =
                root.dataset.theme === "dark"
                    ? "light"
                    : "dark";

            root.dataset.theme = nextTheme;

            try {

                localStorage.setItem(
                    storageKey,
                    nextTheme
                );

            } catch (_) {}

            updateIcon();

        });


        updateIcon();

    });

})();
