// ================= CONFIG =================
const URL_LOGIN = "https://www.plataformaenlinea.com/2017/app/login";
const URL_MONITOREO = "https://www.plataformaenlinea.com/2017/eventos/calendario";

const DISCORD_WEBHOOK = "https://discord.com/api/webhooks/1498826295377920172/hSnReO56qpH-LjkoRsxfNsAvophCkgq3Mo4qQlSNx9RW5xB8v16haDOAZvyH6n7s7flw";
const WHATSAPP_GROUP_NAME = "Plataforma notificaciones";

const CHECK_INTERVAL = 5000;

// ================= LIBS =================
const { chromium } = require("playwright");
const axios = require("axios");
const fs = require("fs");

const { Client, LocalAuth } = require("whatsapp-web.js");
const qrcode = require("qrcode-terminal");

// ================= WHATSAPP =================
let waReady = false;
let grupoCache = null;

const waClient = new Client({
    authStrategy: new LocalAuth()
});

waClient.on("qr", qr => {
    console.log("[WhatsApp] Escanea el QR:");
    qrcode.generate(qr, { small: true });
});

waClient.on("ready", () => {
    console.log("[WhatsApp] Listo");
    waReady = true;
});

waClient.on("auth_failure", () => {
    console.log("[WhatsApp] Error de autenticación");
});

waClient.initialize();

// ================= UTIL =================

function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

// Esperar a que WhatsApp esté realmente listo
async function esperarWhatsApp() {
    console.log("[INFO] Esperando WhatsApp completamente listo...");

    while (!waReady) {
        await sleep(1000);
    }

    // Espera extra para asegurar chats cargados
    await sleep(5000);

    console.log("[OK] WhatsApp listo para uso");
}

// Obtener grupo de forma robusta
async function obtenerGrupo() {
    if (grupoCache) return grupoCache;

    for (let i = 0; i < 5; i++) {
        try {
            const chats = await waClient.getChats();

            if (!chats) {
                console.log("[WARN] Chats aún no disponibles...");
                await sleep(2000);
                continue;
            }

            const grupo = chats.find(c => c.name === WHATSAPP_GROUP_NAME);

            if (grupo) {
                grupoCache = grupo;
                console.log("[OK] Grupo encontrado");
                return grupo;
            }

        } catch (err) {
            console.log("[RETRY WhatsApp]", err.message);
        }

        await sleep(2000);
    }

    console.log("[ERROR] No se encontró el grupo");
    return null;
}

// ================= NOTIFICACIONES =================

async function notificarDiscord(texto) {
    try {
        await axios.post(DISCORD_WEBHOOK, {
            content: `📢 Nuevo cuestionario:\n${texto}`
        });
    } catch (err) {
        console.log("[ERROR Discord]", err.message);
    }
}

async function enviarWhatsApp(texto) {
    try {
        const grupo = await obtenerGrupo();

        if (!grupo) return;

        await waClient.sendMessage(
            grupo.id._serialized,
            `📢 Nuevo cuestionario:\n${texto}`
        );

        console.log("[OK] Enviado a WhatsApp");

    } catch (err) {
        console.log("[ERROR WhatsApp]", err.message);
    }
}

// ================= MAIN =================

(async () => {
    await esperarWhatsApp();

    const browser = await chromium.launch({ headless: true });

    const context = await browser.newContext(
        fs.existsSync("session.json")
            ? { storageState: "session.json" }
            : {}
    );

    const page = await context.newPage();

    // LOGIN SOLO PRIMERA VEZ
    if (!fs.existsSync("session.json")) {
        console.log("[SETUP] Login requerido");

        await page.goto(URL_LOGIN);

        console.log("Inicia sesión y presiona ENTER...");
        await new Promise(resolve => process.stdin.once("data", resolve));

        await context.storageState({ path: "session.json" });
        console.log("[OK] Sesión guardada");
    }

    await page.goto(URL_MONITOREO);

    const vistos = new Set();

    console.log("[INFO] Monitoreando...");

    while (true) {
        try {
            await page.reload();

            const elementos = await page.$$("span.fc-title");

            for (let el of elementos) {
                const texto = (await el.innerText()).trim();

                if (texto.includes("Cuestionario")) {
                    if (!vistos.has(texto)) {
                        vistos.add(texto);

                        console.log("[DETECTADO]", texto);

                        await notificarDiscord(texto);
                        await enviarWhatsApp(texto);
                    }
                }
            }

            await sleep(CHECK_INTERVAL);

        } catch (err) {
            console.log("[ERROR]", err.message);
            await sleep(CHECK_INTERVAL);
        }
    }
})();