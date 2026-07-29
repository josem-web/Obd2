// Service UUIDs comuns para adaptadores BLE OBD2 (HM-10 / ELM327 BLE)
const OBD_SERVICE_UUIDS = [
  "0000ffe0-0000-1000-8000-00805f9b34fb", // HM-10 BLE
  "0000fff0-0000-1000-8000-00805f9b34fb",
  "000018f0-0000-1000-8000-00805f9b34fb"
];

let gattServer;
let rxCharacteristic;
let txCharacteristic;
let isConnected = false;
let pollingInterval;
let rxBuffer = '';

// Elementos DOM
const btnConnect = document.getElementById('btnConnect');
const statusBadge = document.getElementById('statusBadge');
const consoleLog = document.getElementById('consoleLog');

const rpmVal = document.getElementById('rpmVal');
const speedVal = document.getElementById('speedVal');
const tempVal = document.getElementById('tempVal');
const loadVal = document.getElementById('loadVal');

function log(msg) {
  const line = document.createElement('div');
  line.textContent = `> ${msg}`;
  consoleLog.appendChild(line);
  consoleLog.scrollTop = consoleLog.scrollHeight;
}

btnConnect.addEventListener('click', async () => {
  if (isConnected) {
    disconnect();
  } else {
    connect();
  }
});

async function connect() {
  try {
    log("Procurando adaptador Bluetooth...");
    
    // Solicita o dispositivo com filtros de serviços OBD2
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: OBD_SERVICE_UUIDS
    });

    log(`Conectando a: ${device.name || 'ELM327'}`);
    device.addEventListener('gattserverdisconnected', onDisconnected);

    gattServer = await device.gatt.connect();
    
    // Descobre o serviço e características
    let service;
    for (let uuid of OBD_SERVICE_UUIDS) {
      try {
        service = await gattServer.getPrimaryService(uuid);
        if (service) break;
      } catch (e) {}
    }

    if (!service) throw new Error("Serviço ELM327 compatível não encontrado!");

    const characteristics = await service.getCharacteristics();
    // No HM-10, a mesma característica costuma serusada para TX e RX (FFE1)
    txCharacteristic = characteristics[0];
    rxCharacteristic = characteristics[0];

    // Ativa notificações de resposta
    await rxCharacteristic.startNotifications();
    rxCharacteristic.addEventListener('characteristicvaluechanged', handleDataReceived);

    setConnectedState(true);
    log("Conectado! Inicializando comandos AT...");

    // Inicialização do ELM327
    await sendCommand("AT Z");   // Reset
    await sleep(1000);
    await sendCommand("AT SP 0"); // Auto-protocolo
    await sleep(500);

    log("Lendo telemetria...");
    startPolling();

  } catch (err) {
    log(`Erro: ${err.message}`);
    setConnectedState(false);
  }
}

function setConnectedState(status) {
  isConnected = status;
  if (status) {
    statusBadge.textContent = "● Conectado";
    statusBadge.classList.add("connected");
    btnConnect.textContent = "Desconectar";
    btnConnect.classList.add("connected");
  } else {
    statusBadge.textContent = "● Desconectado";
    statusBadge.classList.remove("connected");
    btnConnect.textContent = "Conectar Bluetooth";
    btnConnect.classList.remove("connected");
    clearInterval(pollingInterval);
  }
}

function disconnect() {
  if (gattServer && gattServer.connected) {
    gattServer.disconnect();
  }
  setConnectedState(false);
  log("Desconectado pelo usuário.");
}

function onDisconnected() {
  setConnectedState(false);
  log("Conexão perdida.");
}

async function sendCommand(cmd) {
  if (!txCharacteristic) return;
  const encoder = new TextEncoder();
  const data = encoder.encode(cmd + '\r');
  await txCharacteristic.writeValue(data);
}

function handleDataReceived(event) {
  const decoder = new TextDecoder();
  const chunk = decoder.decode(event.target.value);
  rxBuffer += chunk;

  // A resposta completa do ELM327 termina com o prompt '>'
  if (rxBuffer.includes('>')) {
    const cleanResponse = rxBuffer.replace('>', '').trim();
    parseOBDResponse(cleanResponse);
    rxBuffer = '';
  }
}

// Loop de requisição contínua dos PIDs
function startPolling() {
  const pids = ['010C', '010D', '0105', '0104']; // RPM, Velocidade, Temp, Carga
  let idx = 0;

  pollingInterval = setInterval(async () => {
    if (!isConnected) return;
    await sendCommand(pids[idx]);
    idx = (idx + 1) % pids.length;
  }, 200); // Consulta a cada 200ms
}

// Processador de PIDs OBD-II Padrão
function parseOBDResponse(response) {
  // Remove espaços extras
  const clean = response.replace(/\s+/g, '');

  // Resposta RPM (Mode 01 PID 0C) -> Espera ex: 41 0C XX YY
  if (clean.includes('410C')) {
    const hex = clean.substring(clean.indexOf('410C') + 4, clean.indexOf('410C') + 8);
    if (hex.length === 4) {
      const A = parseInt(hex.substring(0, 2), 16);
      const B = parseInt(hex.substring(2, 4), 16);
      const rpm = Math.round(((A * 256) + B) / 4);
      rpmVal.textContent = rpm;
    }
  }

  // Resposta Velocidade (Mode 01 PID 0D) -> Espera ex: 41 0D XX
  else if (clean.includes('410D')) {
    const hex = clean.substring(clean.indexOf('410D') + 4, clean.indexOf('410D') + 6);
    if (hex.length === 2) {
      const speed = parseInt(hex, 16);
      speedVal.textContent = speed;
    }
  }

  // Resposta Temperatura do Líquido de Arrefecimento (Mode 01 PID 05) -> Espera ex: 41 05 XX
  else if (clean.includes('4105')) {
    const hex = clean.substring(clean.indexOf('4105') + 4, clean.indexOf('4105') + 6);
    if (hex.length === 2) {
      const temp = parseInt(hex, 16) - 40;
      tempVal.textContent = temp;
    }
  }

  // Resposta Carga do Motor (Mode 01 PID 04) -> Espera ex: 41 04 XX
  else if (clean.includes('4104')) {
    const hex = clean.substring(clean.indexOf('4104') + 4, clean.indexOf('4104') + 6);
    if (hex.length === 2) {
      const load = Math.round((parseInt(hex, 16) * 100) / 255);
      loadVal.textContent = load;
    }
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
