// ============================================================================
// Sistema IoT de Monitoramento de Vazão e Volume de Água (ESP32 + YF-S201)
// Comunicação em tempo real com Firebase Realtime Database, calibração
// multiponto por interpolação linear, persistência em NVS e autodiagnóstico.
// ============================================================================

#include <Arduino.h>
#include <WiFi.h>
#include <Preferences.h>
#include <time.h>
#include <sys/time.h>
#include <esp_system.h>
#include <esp_task_wdt.h>
#include <esp_timer.h>
#include <Firebase_ESP_Client.h>
#include "addons/TokenHelper.h"
#include "addons/RTDBHelper.h"

// Configure o Firebase e o Wi-Fi na cópia local antes de gravar a placa.
#define API_KEY "SUA_API_KEY"
#define DATABASE_URL "https://SEU-PROJETO.firebaseio.com"
const char* ID_PAVILHAO = "PAV-Teste";
FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;
bool firebaseAuthOk = false;
unsigned long lastFirebaseUpdate = 0;
const unsigned long FIREBASE_INTERVAL = 60000;
unsigned long lastCommandCheck = 0;
const unsigned long COMMAND_INTERVAL = 15000;
unsigned long lastCalibrationFirebaseUpdate = 0;
const unsigned long CALIB_FIREBASE_INTERVAL = 2000;
const char* ssid = "SUA_REDE_WIFI";
const char* password = "SUA_SENHA_WIFI";
const char* ntpServer = "pool.ntp.org";
const long gmtOffset_sec = -10800;
const int daylightOffset_sec = 0;
Preferences preferences;
const int SENSOR_PIN = 13;

// Frequências em Hz e fatores K em Hz/(L/min). Os extremos limitam a interpolação.
const float FREQ_LIMITE_BAIXO = 1.1691f;
const float K_LIMITE_BAIXO = 2.8981f;
const float FREQ_PONTO_1 = 1.8250f;
const float K_PONTO_1 = 4.0222f;
const float FREQ_PONTO_2 = 2.7155f;
const float K_PONTO_2 = 5.2716f;
const float FREQ_PONTO_3 = 3.5360f;
const float K_PONTO_3 = 6.0042f;
const float FREQ_PONTO_4 = 4.0685f;
const float K_PONTO_4 = 6.3229f;
const float FREQ_PONTO_5 = 5.8675f;
const float K_PONTO_5 = 6.8797f;
const float FREQ_PONTO_6 = 6.5070f;
const float K_PONTO_6 = 7.0417f;
const float FREQ_PONTO_7 = 7.1950f;
const float K_PONTO_7 = 7.0778f;
const float FREQ_PONTO_8 = 7.8963f;
const float K_PONTO_8 = 7.2436f;
const float FREQ_PONTO_9 = 8.7733f;
const float K_PONTO_9 = 7.2879f;
const float FREQ_PONTO_10 = 9.4557f;
const float K_PONTO_10 = 7.3312f;
const float FREQ_PONTO_11 = 11.6423f;
const float K_PONTO_11 = 7.3208f;
const float FREQ_PONTO_12 = 12.2213f;
const float K_PONTO_12 = 7.3249f;
const float FREQ_PONTO_13 = 16.0340f;
const float K_PONTO_13 = 7.3676f;
const float FREQ_LIMITE_ALTO = 88.4647f;
const float K_LIMITE_ALTO = 7.5917f;

float interpolarK(float frequencia, float f1, float k1, float f2, float k2) {
    if (f2 <= f1) {
        return k1;
    }
    return k1 + ((frequencia - f1) / (f2 - f1)) * (k2 - k1);
}

// Interpola K entre pontos vizinhos em toda a faixa calibrada. Fora dela, usa o K do extremo mais próximo.
float calcularFatorK(float frequencia) {
    if (frequencia <= FREQ_LIMITE_BAIXO) {
        return K_LIMITE_BAIXO;
    }
    if (frequencia < FREQ_PONTO_1) {
        return interpolarK(frequencia, FREQ_LIMITE_BAIXO, K_LIMITE_BAIXO, FREQ_PONTO_1, K_PONTO_1);
    }
    if (frequencia < FREQ_PONTO_2) {
        return interpolarK(frequencia, FREQ_PONTO_1, K_PONTO_1, FREQ_PONTO_2, K_PONTO_2);
    }
    if (frequencia < FREQ_PONTO_3) {
        return interpolarK(frequencia, FREQ_PONTO_2, K_PONTO_2, FREQ_PONTO_3, K_PONTO_3);
    }
    if (frequencia < FREQ_PONTO_4) {
        return interpolarK(frequencia, FREQ_PONTO_3, K_PONTO_3, FREQ_PONTO_4, K_PONTO_4);
    }
    if (frequencia < FREQ_PONTO_5) {
        return interpolarK(frequencia, FREQ_PONTO_4, K_PONTO_4, FREQ_PONTO_5, K_PONTO_5);
    }
    if (frequencia < FREQ_PONTO_6) {
        return interpolarK(frequencia, FREQ_PONTO_5, K_PONTO_5, FREQ_PONTO_6, K_PONTO_6);
    }
    if (frequencia < FREQ_PONTO_7) {
        return interpolarK(frequencia, FREQ_PONTO_6, K_PONTO_6, FREQ_PONTO_7, K_PONTO_7);
    }
    if (frequencia < FREQ_PONTO_8) {
        return interpolarK(frequencia, FREQ_PONTO_7, K_PONTO_7, FREQ_PONTO_8, K_PONTO_8);
    }
    if (frequencia < FREQ_PONTO_9) {
        return interpolarK(frequencia, FREQ_PONTO_8, K_PONTO_8, FREQ_PONTO_9, K_PONTO_9);
    }
    if (frequencia < FREQ_PONTO_10) {
        return interpolarK(frequencia, FREQ_PONTO_9, K_PONTO_9, FREQ_PONTO_10, K_PONTO_10);
    }
    if (frequencia < FREQ_PONTO_11) {
        return interpolarK(frequencia, FREQ_PONTO_10, K_PONTO_10, FREQ_PONTO_11, K_PONTO_11);
    }
    if (frequencia < FREQ_PONTO_12) {
        return interpolarK(frequencia, FREQ_PONTO_11, K_PONTO_11, FREQ_PONTO_12, K_PONTO_12);
    }
    if (frequencia < FREQ_PONTO_13) {
        return interpolarK(frequencia, FREQ_PONTO_12, K_PONTO_12, FREQ_PONTO_13, K_PONTO_13);
    }
    if (frequencia < FREQ_LIMITE_ALTO) {
        return interpolarK(frequencia, FREQ_PONTO_13, K_PONTO_13, FREQ_LIMITE_ALTO, K_LIMITE_ALTO);
    }
    return K_LIMITE_ALTO;
}

const float FREQ_TRANSICAO_PERIODO_HZ = 1.5;
portMUX_TYPE pulseMux = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t pulseCount = 0;
volatile uint64_t contadorPulsosAbsoluto = 0;
volatile int64_t ultimoPulsoUsISR = 0;
const uint16_t TAM_BUFFER_PULSOS = 1024;
const uint32_t ATRASO_MAX_CALIBRACAO_MS = 60000UL;
volatile uint32_t historicoPulsosUs[TAM_BUFFER_PULSOS] = {0};
volatile uint16_t indiceHistoricoPulso = 0;
volatile uint16_t quantidadeHistoricoPulso = 0;
const int N_PERIODOS = 5;
volatile uint32_t periodosPulsoUsISR[N_PERIODOS] = {0};
volatile uint8_t periodoIndiceISR = 0;
volatile uint8_t periodoQuantidadeISR = 0;

// Cada borda de subida atualiza a contagem da janela e o total de pulsos desde a inicialização.
void IRAM_ATTR pulseCounter() {
    int64_t agoraUs = esp_timer_get_time();
    uint32_t agoraUs32 = (uint32_t)agoraUs;
    portENTER_CRITICAL_ISR(&pulseMux);
    pulseCount++;
    contadorPulsosAbsoluto++;
    // Guarda os instantes dos últimos 1024 pulsos para reconstruir a contagem no momento do clique de calibração.
    historicoPulsosUs[indiceHistoricoPulso] = agoraUs32;
    indiceHistoricoPulso = (indiceHistoricoPulso + 1) % TAM_BUFFER_PULSOS;
    if (quantidadeHistoricoPulso < TAM_BUFFER_PULSOS) {
        quantidadeHistoricoPulso++;
    }
    if (ultimoPulsoUsISR > 0) {
        uint64_t intervalo = agoraUs - ultimoPulsoUsISR;
        if (intervalo > 0 && intervalo <= UINT32_MAX) {
            periodosPulsoUsISR[periodoIndiceISR] = (uint32_t)intervalo;
            periodoIndiceISR = (periodoIndiceISR + 1) % N_PERIODOS;
            if (periodoQuantidadeISR < N_PERIODOS) {
                periodoQuantidadeISR++;
            }
        }
    }
    ultimoPulsoUsISR = agoraUs;
    portEXIT_CRITICAL_ISR(&pulseMux);
}

float flowRate = 0.0;
float flowRateMedia = 0.0;
float totalVolumeLiters = 0.0;
float fatorKAtual = K_LIMITE_ALTO;
float vazaoIntervaloFirebase = 0.0f;
float volumeUltimoEnvioFirebase = 0.0f;
unsigned long instanteUltimoEnvioFirebase = 0;
float frequenciaBrutaHz = 0.0;
float frequenciaMedia10s = 0.0;
float frequenciaPeriodoHz = 0.0;
float frequenciaUsadaHz = 0.0;
float periodoMedianoMs = 0.0;
bool usandoMetodoPeriodo = false;
uint32_t pulsosUltimoIntervalo = 0;
unsigned long ultimoIntervaloSensorMs = 0;
uint32_t janela10Pulsos[10] = {0};
uint32_t janela10Ms[10] = {0};
int janela10Indice = 0;
int janela10Quantidade = 0;
float janela60Volume[60] = {0};
uint32_t janela60Ms[60] = {0};
int janela60Indice = 0;
int janela60Quantidade = 0;
bool calibracaoAtiva = false;
uint64_t calibracaoInicioCliqueMs = 0;
uint64_t calibracaoFimCliqueMs = 0;
uint64_t calibracaoContadorInicio = 0;
uint64_t calibracaoPulsosTotal = 0;
bool calibracaoValida = true;
String calibracaoErro = "Nenhum";
long calibracaoAtrasoInicioMs = 0;
long calibracaoAtrasoFimMs = 0;
uint32_t calibracaoAmostras = 0;
uint32_t calibracaoAmostrasComPulso = 0;
uint32_t calibracaoIntervalosSemPulso = 0;
uint64_t calibracaoTempoSemPulsoMs = 0;
float calibracaoFreqAtual = 0.0;
float calibracaoFreqMin = 0.0;
float calibracaoFreqMax = 0.0;
String motivoUltimoReset = "DESCONHECIDO";
uint32_t contadorBoots = 0;
uint32_t contadorQuedasWifi = 0;
time_t bootTimestamp = 0;
time_t ultimoFirebaseOkTimestamp = 0;
float totalNoUltimoFirebaseOk = 0.0;
String ultimoErroFirebase = "Nenhum";
long ultimoGapSegundos = 0;
float ultimoGapVolume = 0.0;
bool ultimoGapMedicaoConfiavel = true;
time_t ultimoGapInicio = 0;
time_t ultimoGapFim = 0;
String ultimoGapCausa = "Nenhuma falha registrada";
String evidenciaUltimoGap = "Sem evidencias adicionais";
bool houveQuedaWifiDesdeUltimoFirebase = false;
wl_status_t wifiStatusAnterior = WL_IDLE_STATUS;
time_t ultimaQuedaWifiTimestamp = 0;
time_t ultimaReconexaoWifiTimestamp = 0;
bool watchdogConfigurado = false;
unsigned long previousMillis = 0;
unsigned long lastSerialPrint = 0;
unsigned long lastSaveTime = 0;
const unsigned long INTERVALO_SALVAR_FLASH = 600000UL;
const float DELTA_VOLUME_SALVAR = 7.0f;
float volumeNoUltimoSalvamento = 0.0f;
time_t ultimoSalvamentoTimestamp = 0;
unsigned long ultimaTentativaNTP = 0;
unsigned long ultimaTentativaWifi = 0;
bool horaAindaNaoSincronizada = false;
int lastHour = -1;
int lastDay = -1;
int lastMonth = -1;
int lastYear = -1;
float volumeThisHour = 0.0;
float volumeThisDay = 0.0;
float volumeThisWeek = 0.0;
float volumeThisMonth = 0.0;
float volumeThisYear = 0.0;
float volumeHora[24] = {0};
float volumeDia[7] = {0};
float volumeSemana[8] = {0};
float volumeMes[12] = {0};
float volumeAno[5] = {0};
bool pendenteHistorico24h = false;
bool pendenteHistorico7d = false;
bool pendenteHistoricoSemanas = false;
bool pendenteHistoricoMeses = false;
bool pendenteHistoricoAnos = false;

uint32_t calcularMediana(uint32_t valores[], int quantidade) {
    if (quantidade <= 0) {
        return 0;
    }
    uint32_t copia[N_PERIODOS];
    for (int i = 0; i < quantidade; i++) {
        copia[i] = valores[i];
    }
    for (int i = 0; i < quantidade - 1; i++) {
        for (int j = i + 1; j < quantidade; j++) {
            if (copia[j] < copia[i]) {
                uint32_t temp = copia[i];
                copia[i] = copia[j];
                copia[j] = temp;
            }
        }
    }
    if (quantidade % 2 == 1) {
        return copia[quantidade / 2];
    }
    return (copia[quantidade / 2 - 1] + copia[quantidade / 2]) / 2;
}

String textoMotivoReset(esp_reset_reason_t motivo) {
    switch (motivo) {
    case ESP_RST_POWERON:
        return "POWER_ON";
    case ESP_RST_EXT:
        return "RESET_EXTERNO";
    case ESP_RST_SW:
        return "SOFTWARE_RESTART";
    case ESP_RST_PANIC:
        return "PANIC/EXCECAO";
    case ESP_RST_INT_WDT:
        return "INTERRUPT_WATCHDOG";
    case ESP_RST_TASK_WDT:
        return "TASK_WATCHDOG";
    case ESP_RST_WDT:
        return "OUTRO_WATCHDOG";
    case ESP_RST_DEEPSLEEP:
        return "DEEP_SLEEP";
    case ESP_RST_BROWNOUT:
        return "BROWNOUT/BAIXA_TENSAO";
    case ESP_RST_SDIO:
        return "SDIO";
    default:
        return "DESCONHECIDO";
    }
}

String explicacaoMotivoReset(esp_reset_reason_t motivo) {
    switch (motivo) {
    case ESP_RST_POWERON:
        return "O ESP32 iniciou apos receber alimentacao. "
               "Pode representar retorno de energia ou religamento.";
    case ESP_RST_EXT:
        return "O ESP32 recebeu um sinal externo de reset.";
    case ESP_RST_SW:
        return "O ESP32 foi reiniciado por software, "
               "por exemplo pelo comando remoto.";
    case ESP_RST_PANIC:
        return "O programa encontrou uma excecao grave "
               "e o ESP32 reiniciou.";
    case ESP_RST_INT_WDT:
        return "O watchdog de interrupcao detectou "
               "um bloqueio excessivamente longo.";
    case ESP_RST_TASK_WDT:
        return "Uma tarefa monitorada ficou tempo demais "
               "sem alimentar o Task Watchdog. "
               "Isso indica bloqueio ou travamento prolongado, "
               "mas nao identifica sozinho qual operacao causou o problema.";
    case ESP_RST_WDT:
        return "Um watchdog do sistema provocou o reinicio.";
    case ESP_RST_DEEPSLEEP:
        return "O ESP32 acordou do modo deep sleep.";
    case ESP_RST_BROWNOUT:
        return "A tensao de alimentacao caiu abaixo "
               "do limite seguro e ocorreu brownout.";
    default:
        return "O motivo do ultimo reset nao pôde ser detalhado.";
    }
}

bool horarioValido() { return time(nullptr) > 1700000000; }

// Configura o Task Watchdog (120 s) para reiniciar o ESP32 em caso de travamento prolongado no loop.
void configurarWatchdog() {
    esp_task_wdt_config_t cfg = {};
    cfg.timeout_ms = 120000;
    cfg.idle_core_mask = 0;
    cfg.trigger_panic = true;
    esp_err_t err = esp_task_wdt_reconfigure(&cfg);
    if (err == ESP_ERR_INVALID_STATE) {
        err = esp_task_wdt_init(&cfg);
    }
    if (err == ESP_OK || err == ESP_ERR_INVALID_STATE) {
        if (esp_task_wdt_status(NULL) != ESP_OK) {
            esp_task_wdt_add(NULL);
        }
    }
    watchdogConfigurado = (esp_task_wdt_status(NULL) == ESP_OK);
    Serial.print("Watchdog: ");
    Serial.println(watchdogConfigurado ? "ATIVO - 120 s" : "NAO ATIVO");
}

// Persiste acumuladores, históricos, diagnósticos e flags de pendência na NVS (memória Flash).
void salvarDados() {
    preferences.putFloat("total", totalVolumeLiters);
    preferences.putFloat("hour", volumeThisHour);
    preferences.putFloat("day", volumeThisDay);
    preferences.putFloat("week", volumeThisWeek);
    preferences.putFloat("month", volumeThisMonth);
    preferences.putFloat("year", volumeThisYear);
    for (int i = 0; i < 24; i++) {
        preferences.putFloat(("h" + String(i)).c_str(), volumeHora[i]);
    }
    for (int i = 0; i < 7; i++) {
        preferences.putFloat(("d" + String(i)).c_str(), volumeDia[i]);
    }
    for (int i = 0; i < 8; i++) {
        preferences.putFloat(("s" + String(i)).c_str(), volumeSemana[i]);
    }
    for (int i = 0; i < 12; i++) {
        preferences.putFloat(("m" + String(i)).c_str(), volumeMes[i]);
    }
    for (int i = 0; i < 5; i++) {
        preferences.putFloat(("a" + String(i)).c_str(), volumeAno[i]);
    }
    if (horarioValido()) {
        ultimoSalvamentoTimestamp = time(nullptr);
        preferences.putULong64("lastTs", (uint64_t)ultimoSalvamentoTimestamp);
    }
    preferences.putUInt("boots", contadorBoots);
    preferences.putUInt("wifiDrops", contadorQuedasWifi);
    preferences.putULong64("lastFbTs", (uint64_t)ultimoFirebaseOkTimestamp);
    preferences.putFloat("lastFbVol", totalNoUltimoFirebaseOk);
    preferences.putLong("gapSec", ultimoGapSegundos);
    preferences.putFloat("gapVol", ultimoGapVolume);
    preferences.putBool("gapOk", ultimoGapMedicaoConfiavel);
    preferences.putULong64("gapIni", (uint64_t)ultimoGapInicio);
    preferences.putULong64("gapFim", (uint64_t)ultimoGapFim);
    preferences.putString("gapCause", ultimoGapCausa);
    preferences.putString("gapEv", evidenciaUltimoGap);
    preferences.putBool("pend24", pendenteHistorico24h);
    preferences.putBool("pend7d", pendenteHistorico7d);
    preferences.putBool("pendSem", pendenteHistoricoSemanas);
    preferences.putBool("pendMes", pendenteHistoricoMeses);
    preferences.putBool("pendAno", pendenteHistoricoAnos);
    volumeNoUltimoSalvamento = totalVolumeLiters;
    lastSaveTime = millis();
}

// Retoma o último estado gravado na memória não volátil. Pulsos posteriores à gravação podem se perder num desligamento.
void carregarDados() {
    totalVolumeLiters = preferences.getFloat("total", 0);
    volumeThisHour = preferences.getFloat("hour", 0);
    volumeThisDay = preferences.getFloat("day", 0);
    volumeThisWeek = preferences.getFloat("week", 0);
    volumeThisMonth = preferences.getFloat("month", 0);
    volumeThisYear = preferences.getFloat("year", 0);
    ultimoSalvamentoTimestamp = (time_t)preferences.getULong64("lastTs", 0);
    for (int i = 0; i < 24; i++) {
        volumeHora[i] = preferences.getFloat(("h" + String(i)).c_str(), 0);
    }
    for (int i = 0; i < 7; i++) {
        volumeDia[i] = preferences.getFloat(("d" + String(i)).c_str(), 0);
    }
    for (int i = 0; i < 8; i++) {
        volumeSemana[i] = preferences.getFloat(("s" + String(i)).c_str(), 0);
    }
    for (int i = 0; i < 12; i++) {
        volumeMes[i] = preferences.getFloat(("m" + String(i)).c_str(), 0);
    }
    for (int i = 0; i < 5; i++) {
        volumeAno[i] = preferences.getFloat(("a" + String(i)).c_str(), 0);
    }
    contadorBoots = preferences.getUInt("boots", 0);
    contadorQuedasWifi = preferences.getUInt("wifiDrops", 0);
    ultimoFirebaseOkTimestamp = (time_t)preferences.getULong64("lastFbTs", 0);
    totalNoUltimoFirebaseOk = preferences.getFloat("lastFbVol", totalVolumeLiters);
    ultimoGapSegundos = preferences.getLong("gapSec", 0);
    ultimoGapVolume = preferences.getFloat("gapVol", 0);
    ultimoGapMedicaoConfiavel = preferences.getBool("gapOk", true);
    ultimoGapInicio = (time_t)preferences.getULong64("gapIni", 0);
    ultimoGapFim = (time_t)preferences.getULong64("gapFim", 0);
    ultimoGapCausa = preferences.getString("gapCause", "Nenhuma falha registrada");
    evidenciaUltimoGap = preferences.getString("gapEv", "Sem evidencias adicionais");
    pendenteHistorico24h = preferences.getBool("pend24", false);
    pendenteHistorico7d = preferences.getBool("pend7d", false);
    pendenteHistoricoSemanas = preferences.getBool("pendSem", false);
    pendenteHistoricoMeses = preferences.getBool("pendMes", false);
    pendenteHistoricoAnos = preferences.getBool("pendAno", false);
}

uint64_t agoraEpochMs() {
    struct timeval tv;
    gettimeofday(&tv, nullptr);
    return (uint64_t)tv.tv_sec * 1000ULL + (uint64_t)tv.tv_usec / 1000ULL;
}

// Recupera a contagem no instante do clique enquanto o histórico circular ainda cobre esse instante.
bool reconstruirContadorNoClique(uint64_t cliqueEpochMs, uint64_t& contadorNoClique,
                                 long& atrasoMs) {
    atrasoMs = 0;
    contadorNoClique = 0;
    if (!horarioValido() || cliqueEpochMs == 0) {
        return false;
    }
    uint64_t agoraMs = agoraEpochMs();
    int64_t atrasoCalculado = (int64_t)agoraMs - (int64_t)cliqueEpochMs;
    if (atrasoCalculado < -1000) {
        return false;
    }
    if (atrasoCalculado < 0) {
        atrasoCalculado = 0;
    }
    atrasoMs = (long)atrasoCalculado;
    if (atrasoCalculado > ATRASO_MAX_CALIBRACAO_MS) {
        return false;
    }
    if (bootTimestamp > 0) {
        uint64_t bootMs = (uint64_t)bootTimestamp * 1000ULL;
        if (cliqueEpochMs + 1000ULL < bootMs) {
            return false;
        }
    }
    uint32_t atrasoUs = (uint32_t)(atrasoCalculado * 1000LL);
    uint64_t totalAgora = 0;
    uint16_t quantidade = 0;
    uint16_t proximoIndice = 0;
    uint32_t agoraUs32 = 0;
    uint16_t pulsosDepoisDoClique = 0;
    bool encontrouPulsoAnteriorAoClique = false;
    portENTER_CRITICAL(&pulseMux);
    agoraUs32 = (uint32_t)esp_timer_get_time();
    totalAgora = contadorPulsosAbsoluto;
    quantidade = quantidadeHistoricoPulso;
    proximoIndice = indiceHistoricoPulso;
    for (int n = 0; n < quantidade; n++) {
        int idx = (proximoIndice - 1 - n + TAM_BUFFER_PULSOS) % TAM_BUFFER_PULSOS;
        uint32_t instantePulsoUs = historicoPulsosUs[idx];
        uint32_t idadePulsoUs = agoraUs32 - instantePulsoUs;
        if (idadePulsoUs <= atrasoUs) {
            pulsosDepoisDoClique++;
        } else {
            encontrouPulsoAnteriorAoClique = true;
            break;
        }
    }
    portEXIT_CRITICAL(&pulseMux);
    if (quantidade == TAM_BUFFER_PULSOS && !encontrouPulsoAnteriorAoClique) {
        return false;
    }
    if (totalAgora < pulsosDepoisDoClique) {
        return false;
    }
    contadorNoClique = totalAgora - pulsosDepoisDoClique;
    return true;
}

// Usa a contagem no instante em que o operador clicou, pois o comando pode chegar ao ESP32 com atraso.
bool iniciarCalibracao(uint64_t instanteCliqueMs) {
    calibracaoInicioCliqueMs = instanteCliqueMs;
    calibracaoFimCliqueMs = 0;
    calibracaoAtrasoInicioMs = 0;
    calibracaoAtrasoFimMs = 0;
    uint64_t contadorInicio = 0;
    long atrasoInicio = 0;
    bool conseguiu = reconstruirContadorNoClique(instanteCliqueMs, contadorInicio, atrasoInicio);
    calibracaoAtrasoInicioMs = atrasoInicio;
    if (!conseguiu) {
        calibracaoAtiva = false;
        calibracaoValida = false;
        calibracaoPulsosTotal = 0;
        calibracaoErro =
            "Inicio invalido: horario nao sincronizado, atraso maior que 60 s, reinicio do ESP ou buffer insuficiente.";
        Serial.println("CALIBRACAO NAO INICIADA");
        Serial.println(calibracaoErro);
        return false;
    }
    calibracaoAtiva = true;
    calibracaoValida = true;
    calibracaoErro = "Nenhum";
    calibracaoContadorInicio = contadorInicio;
    uint64_t totalAgora;
    portENTER_CRITICAL(&pulseMux);
    totalAgora = contadorPulsosAbsoluto;
    portEXIT_CRITICAL(&pulseMux);
    calibracaoPulsosTotal =
        (totalAgora >= calibracaoContadorInicio) ? (totalAgora - calibracaoContadorInicio) : 0;
    calibracaoAmostras = 0;
    calibracaoAmostrasComPulso = 0;
    calibracaoIntervalosSemPulso = 0;
    calibracaoTempoSemPulsoMs = 0;
    calibracaoFreqAtual = 0;
    calibracaoFreqMin = 0;
    calibracaoFreqMax = 0;
    Serial.println("CALIBRACAO INICIADA PELO HORARIO DO CLIQUE");
    Serial.print("Atraso do comando INICIAR: ");
    Serial.print(calibracaoAtrasoInicioMs);
    Serial.println(" ms");
    Serial.print("Pulsos recuperados desde o clique: ");
    Serial.println((unsigned long long)calibracaoPulsosTotal);
    return true;
}

// O total do ensaio é a diferença entre os contadores reconstruídos nos cliques de início e fim.
bool pararCalibracao(uint64_t instanteCliqueMs) {
    calibracaoFimCliqueMs = instanteCliqueMs;
    calibracaoAtrasoFimMs = 0;
    if (!calibracaoAtiva) {
        calibracaoAtiva = false;
        calibracaoValida = false;
        calibracaoErro = "Nao havia uma calibracao ativa no ESP32.";
        Serial.println("CALIBRACAO PARAR RECEBIDO, MAS NAO HAVIA ENSAIO ATIVO");
        return false;
    }
    uint64_t contadorFim = 0;
    long atrasoFim = 0;
    bool conseguiu = reconstruirContadorNoClique(instanteCliqueMs, contadorFim, atrasoFim);
    calibracaoAtrasoFimMs = atrasoFim;
    calibracaoAtiva = false;
    if (!conseguiu) {
        calibracaoValida = false;
        calibracaoErro =
            "Fim invalido: horario nao sincronizado, atraso maior que 60 s, reinicio do ESP ou buffer insuficiente.";
        Serial.println("CALIBRACAO ENCERRADA, MAS INVALIDA");
        Serial.println(calibracaoErro);
        return false;
    }
    if (calibracaoInicioCliqueMs == 0 || calibracaoFimCliqueMs <= calibracaoInicioCliqueMs) {
        calibracaoValida = false;
        calibracaoErro = "Horario final anterior ou igual ao horario inicial.";
        Serial.println(calibracaoErro);
        return false;
    }
    if (contadorFim < calibracaoContadorInicio) {
        calibracaoValida = false;
        calibracaoErro = "Contagem de pulsos inconsistente.";
        Serial.println(calibracaoErro);
        return false;
    }
    calibracaoPulsosTotal = contadorFim - calibracaoContadorInicio;
    calibracaoValida = true;
    calibracaoErro = "Nenhum";
    Serial.println("CALIBRACAO ENCERRADA PELO HORARIO DO CLIQUE");
    Serial.print("Atraso do comando PARAR: ");
    Serial.print(calibracaoAtrasoFimMs);
    Serial.println(" ms");
    Serial.print("Pulsos entre os dois cliques: ");
    Serial.println((unsigned long long)calibracaoPulsosTotal);
    return true;
}

float calibracaoDuracaoSegundos() {
    if (calibracaoInicioCliqueMs == 0) {
        return 0;
    }
    uint64_t fimMs = 0;
    if (calibracaoAtiva) {
        fimMs = agoraEpochMs();
    } else {
        fimMs = calibracaoFimCliqueMs;
    }
    if (fimMs <= calibracaoInicioCliqueMs) {
        return 0;
    }
    return (float)(fimMs - calibracaoInicioCliqueMs) / 1000.0f;
}

float calibracaoFrequenciaMedia() {
    float duracao = calibracaoDuracaoSegundos();
    if (duracao <= 0) {
        return 0;
    }
    return (float)calibracaoPulsosTotal / duracao;
}

void deslocarHistorico(float vetor[], int tamanho, int passos) {
    if (passos <= 0) {
        return;
    }
    if (passos >= tamanho) {
        for (int i = 0; i < tamanho; i++) {
            vetor[i] = 0.0f;
        }
        return;
    }
    for (int i = tamanho - 1; i >= passos; i--) {
        vetor[i] = vetor[i - passos];
    }
    for (int i = 0; i < passos; i++) {
        vetor[i] = 0.0f;
    }
}

time_t inicioDaHora(time_t timestamp) {
    struct tm t;
    localtime_r(&timestamp, &t);
    t.tm_min = 0;
    t.tm_sec = 0;
    return mktime(&t);
}

time_t inicioDoDia(time_t timestamp) {
    struct tm t;
    localtime_r(&timestamp, &t);
    t.tm_hour = 0;
    t.tm_min = 0;
    t.tm_sec = 0;
    return mktime(&t);
}

time_t inicioDaSemana(time_t timestamp) {
    struct tm t;
    localtime_r(&timestamp, &t);
    t.tm_mday -= t.tm_wday;
    t.tm_hour = 0;
    t.tm_min = 0;
    t.tm_sec = 0;
    return mktime(&t);
}

// Com o relógio sincronizado, reposiciona os volumes salvos nos períodos corretos do histórico.
void reconciliarPeriodosAposBoot() {
    if (!horarioValido()) {
        return;
    }
    time_t agora = time(nullptr);
    struct tm atual;
    localtime_r(&agora, &atual);
    if (ultimoSalvamentoTimestamp <= 0 || ultimoSalvamentoTimestamp > agora) {
        lastHour = atual.tm_hour;
        lastDay = atual.tm_wday;
        lastMonth = atual.tm_mon;
        lastYear = atual.tm_year;
        return;
    }
    struct tm salvo;
    localtime_r(&ultimoSalvamentoTimestamp, &salvo);
    long horasPassadas =
        (long)(difftime(inicioDaHora(agora), inicioDaHora(ultimoSalvamentoTimestamp)) / 3600.0);
    long diasPassados =
        (long)(difftime(inicioDoDia(agora), inicioDoDia(ultimoSalvamentoTimestamp)) / 86400.0);
    long semanasPassadas =
        (long)(difftime(inicioDaSemana(agora), inicioDaSemana(ultimoSalvamentoTimestamp)) /
               604800.0);
    int mesesPassados = ((atual.tm_year - salvo.tm_year) * 12) + (atual.tm_mon - salvo.tm_mon);
    int anosPassados = atual.tm_year - salvo.tm_year;
    if (horasPassadas > 0) {
        int passos = horasPassadas > 24 ? 24 : (int)horasPassadas;
        deslocarHistorico(volumeHora, 24, passos);
        if (horasPassadas <= 24) {
            volumeHora[horasPassadas - 1] = volumeThisHour;
        }
        volumeThisHour = 0.0f;
        pendenteHistorico24h = true;
    }
    if (diasPassados > 0) {
        int passos = diasPassados > 7 ? 7 : (int)diasPassados;
        deslocarHistorico(volumeDia, 7, passos);
        if (diasPassados <= 7) {
            volumeDia[diasPassados - 1] = volumeThisDay;
        }
        volumeThisDay = 0.0f;
        pendenteHistorico7d = true;
    }
    if (semanasPassadas > 0) {
        int passos = semanasPassadas > 8 ? 8 : (int)semanasPassadas;
        deslocarHistorico(volumeSemana, 8, passos);
        if (semanasPassadas <= 8) {
            volumeSemana[semanasPassadas - 1] = volumeThisWeek;
        }
        volumeThisWeek = 0.0f;
        pendenteHistoricoSemanas = true;
    }
    if (mesesPassados > 0) {
        int passos = mesesPassados > 12 ? 12 : mesesPassados;
        deslocarHistorico(volumeMes, 12, passos);
        if (mesesPassados <= 12) {
            volumeMes[mesesPassados - 1] = volumeThisMonth;
        }
        volumeThisMonth = 0.0f;
        pendenteHistoricoMeses = true;
    }
    if (anosPassados > 0) {
        int passos = anosPassados > 5 ? 5 : anosPassados;
        deslocarHistorico(volumeAno, 5, passos);
        if (anosPassados <= 5) {
            volumeAno[anosPassados - 1] = volumeThisYear;
        }
        volumeThisYear = 0.0f;
        pendenteHistoricoAnos = true;
    }
    lastHour = atual.tm_hour;
    lastDay = atual.tm_wday;
    lastMonth = atual.tm_mon;
    lastYear = atual.tm_year;
    if (horasPassadas > 0 || diasPassados > 0 || semanasPassadas > 0 || mesesPassados > 0 ||
        anosPassados > 0) {
        Serial.println("PERIODOS: virada detectada durante reboot/falta de energia");
        salvarDados();
    }
}

// Compara o intervalo sem envio com os registros de reinício e de Wi-Fi para indicar a causa provável.
void atualizarDiagnosticoGap(time_t agora) {
    if (!horarioValido() || ultimoFirebaseOkTimestamp <= 0) {
        return;
    }
    long gap = agora - ultimoFirebaseOkTimestamp;
    if (gap <= 180) {
        return;
    }
    ultimoGapSegundos = gap;
    ultimoGapInicio = ultimoFirebaseOkTimestamp;
    ultimoGapFim = agora;
    ultimoGapVolume = totalVolumeLiters - totalNoUltimoFirebaseOk;
    if (ultimoGapVolume < 0) {
        ultimoGapVolume = 0;
    }
    bool houveReinicio = (bootTimestamp > 0 && bootTimestamp > ultimoFirebaseOkTimestamp);
    if (houveReinicio) {
        ultimoGapCausa = "REINICIO: " + motivoUltimoReset;
        evidenciaUltimoGap = "O horario de inicializacao do ESP ocorreu "
                             "dentro do periodo sem comunicacao.";
        ultimoGapMedicaoConfiavel = false;
    } else if (houveQuedaWifiDesdeUltimoFirebase) {
        ultimoGapCausa = "QUEDA/FALHA DE WIFI";
        evidenciaUltimoGap = "O proprio ESP detectou que WiFi.status() "
                             "deixou o estado WL_CONNECTED durante o periodo.";
        ultimoGapMedicaoConfiavel = true;
    } else {
        ultimoGapCausa = "FIREBASE/INTERNET OU BLOQUEIO DE COMUNICACAO";
        evidenciaUltimoGap = "Nao foi detectada queda do Wi-Fi, "
                             "mas os envios normais ao Firebase deixaram "
                             "de ser concluidos durante o periodo.";
        ultimoGapMedicaoConfiavel = true;
    }
}

void montarJsonCalibracao(FirebaseJson& json) {
    float duracao = calibracaoDuracaoSegundos();
    float porcentagemTempoSemPulso = 0;
    if (duracao > 0) {
        porcentagemTempoSemPulso = (calibracaoTempoSemPulsoMs / (duracao * 1000.0f)) * 100.0f;
        if (porcentagemTempoSemPulso > 100.0f) {
            porcentagemTempoSemPulso = 100.0f;
        }
    }
    json.set("ativa", calibracaoAtiva);
    json.set("duracaoSegundos", duracao);
    json.set("pulsosTotais", (double)calibracaoPulsosTotal);
    json.set("pulsosUltimoIntervalo", (double)pulsosUltimoIntervalo);
    json.set("intervaloUltimaLeituraMs", (double)ultimoIntervaloSensorMs);
    json.set("frequenciaContagemHz", frequenciaBrutaHz);
    json.set("frequenciaMedia10sHz", frequenciaMedia10s);
    json.set("periodoMedianoMs", periodoMedianoMs);
    json.set("frequenciaPeriodoHz", frequenciaPeriodoHz);
    json.set("frequenciaUsadaHz", frequenciaUsadaHz);
    json.set("metodoUsado", usandoMetodoPeriodo ? "PERIODO_ENTRE_PULSOS" : "CONTAGEM_NA_JANELA");
    json.set("frequenciaMediaEnsaioHz", calibracaoFrequenciaMedia());
    json.set("frequenciaMinComPulsoHz", calibracaoAmostrasComPulso > 0 ? calibracaoFreqMin : 0);
    json.set("frequenciaMaxHz", calibracaoFreqMax);
    json.set("intervalosSemPulso", (double)calibracaoIntervalosSemPulso);
    json.set("amostrasTotais", (double)calibracaoAmostras);
    json.set("amostrasComPulso", (double)calibracaoAmostrasComPulso);
    json.set("percentualTempoSemPulso", porcentagemTempoSemPulso);
    json.set("vazaoEstimadaAtual", frequenciaUsadaHz / fatorKAtual);
    json.set("vazaoEstimadaPeriodo", frequenciaPeriodoHz / fatorKAtual);
    json.set("fatorAtual", fatorKAtual);
    json.set("valida", calibracaoValida);
    json.set("erro", calibracaoErro);
    json.set("atrasoInicioMs", calibracaoAtrasoInicioMs);
    json.set("atrasoFimMs", calibracaoAtrasoFimMs);
    json.set("inicioCliqueMs", (double)calibracaoInicioCliqueMs);
    json.set("fimCliqueMs", (double)calibracaoFimCliqueMs);
}

void enviarCalibracaoParaFirebase() {
    if (!Firebase.ready() || WiFi.status() != WL_CONNECTED) {
        return;
    }
    FirebaseJson json;
    montarJsonCalibracao(json);
    String caminho = "/calibracao/" + String(ID_PAVILHAO);
    Firebase.RTDB.setJSONAsync(&fbdo, caminho.c_str(), &json);
}

bool enviarCalibracaoParaFirebaseConfirmado() {
    if (!Firebase.ready() || WiFi.status() != WL_CONNECTED) {
        ultimoErroFirebase = "Calibracao: WiFi/Firebase indisponivel";
        Serial.println(ultimoErroFirebase);
        return false;
    }
    FirebaseJson json;
    montarJsonCalibracao(json);
    String caminho = "/calibracao/" + String(ID_PAVILHAO);
    Serial.print("CALIBRACAO: enviando estado ao Firebase. ativa=");
    Serial.println(calibracaoAtiva ? "true" : "false");
    if (Firebase.RTDB.setJSON(&fbdo, caminho.c_str(), &json)) {
        ultimoErroFirebase = "Nenhum";
        Serial.print("CALIBRACAO: Firebase confirmou. ativa=");
        Serial.println(calibracaoAtiva ? "true" : "false");
        return true;
    }
    ultimoErroFirebase = "Calibracao: " + fbdo.errorReason();
    Serial.print("CALIBRACAO: ERRO FIREBASE: ");
    Serial.println(fbdo.errorReason());
    return false;
}

// Zera medições e históricos locais preservando os contadores de boot e quedas de Wi-Fi.
void zerarTodosDados() {
    uint32_t bootsPreservados = contadorBoots;
    uint32_t quedasPreservadas = contadorQuedasWifi;
    preferences.clear();
    totalVolumeLiters = 0;
    volumeThisHour = 0;
    volumeThisDay = 0;
    volumeThisWeek = 0;
    volumeThisMonth = 0;
    volumeThisYear = 0;
    for (int i = 0; i < 24; i++) {
        volumeHora[i] = 0;
    }
    for (int i = 0; i < 7; i++) {
        volumeDia[i] = 0;
    }
    for (int i = 0; i < 8; i++) {
        volumeSemana[i] = 0;
    }
    for (int i = 0; i < 12; i++) {
        volumeMes[i] = 0;
    }
    for (int i = 0; i < 5; i++) {
        volumeAno[i] = 0;
    }
    flowRate = 0;
    flowRateMedia = 0;
    janela10Indice = 0;
    janela10Quantidade = 0;
    janela60Indice = 0;
    janela60Quantidade = 0;
    for (int i = 0; i < 10; i++) {
        janela10Pulsos[i] = 0;
        janela10Ms[i] = 0;
    }
    for (int i = 0; i < 60; i++) {
        janela60Volume[i] = 0;
        janela60Ms[i] = 0;
    }
    portENTER_CRITICAL(&pulseMux);
    pulseCount = 0;
    portEXIT_CRITICAL(&pulseMux);
    contadorBoots = bootsPreservados;
    contadorQuedasWifi = quedasPreservadas;
    pendenteHistorico24h = true;
    pendenteHistorico7d = true;
    pendenteHistoricoSemanas = true;
    pendenteHistoricoMeses = true;
    pendenteHistoricoAnos = true;
    salvarDados();
}

// Lê no Firebase os pedidos do painel destinados a este pavilhão, como iniciar ou encerrar um ensaio.
void processarComandosFirebase() {
    if (!Firebase.ready() || WiFi.status() != WL_CONNECTED) {
        return;
    }
    String base = "/comandos/" + String(ID_PAVILHAO);
    if (!Firebase.RTDB.getJSON(&fbdo, base.c_str())) {
        ultimoErroFirebase = "Comandos: " + fbdo.errorReason();
        Serial.println(ultimoErroFirebase);
        return;
    }
    FirebaseJson* cmd = fbdo.to<FirebaseJson*>();
    if (!cmd) {
        return;
    }
    FirebaseJsonData dado;
    bool comandoZerar = false;
    bool comandoCalibrarIniciar = false;
    bool comandoCalibrarParar = false;
    bool comandoReiniciar = false;
    uint64_t comandoInicioCliqueMs = 0;
    uint64_t comandoFimCliqueMs = 0;
    cmd->get(dado, "zerar");
    if (dado.success) {
        comandoZerar = dado.to<bool>();
    }
    cmd->get(dado, "calibracao/iniciar");
    if (dado.success) {
        comandoCalibrarIniciar = dado.to<bool>();
    }
    cmd->get(dado, "calibracao/parar");
    if (dado.success) {
        comandoCalibrarParar = dado.to<bool>();
    }
    cmd->get(dado, "calibracao/inicioCliqueMs");
    if (dado.success) {
        comandoInicioCliqueMs = (uint64_t)dado.to<double>();
    }
    cmd->get(dado, "calibracao/fimCliqueMs");
    if (dado.success) {
        comandoFimCliqueMs = (uint64_t)dado.to<double>();
    }
    cmd->get(dado, "reiniciar");
    if (dado.success) {
        comandoReiniciar = dado.to<bool>();
    }
    if (comandoZerar) {
        String caminho = base + "/zerar";
        if (Firebase.RTDB.setBool(&fbdo, caminho.c_str(), false)) {
            zerarTodosDados();
            Serial.println("ZERADO REMOTAMENTE");
        } else {
            ultimoErroFirebase = "Confirmacao zerar: " + fbdo.errorReason();
            Serial.println(ultimoErroFirebase);
        }
    }
    if (comandoCalibrarParar) {
        Serial.println("COMANDO RECEBIDO: PARAR CALIBRACAO");
        bool paradaValida = pararCalibracao(comandoFimCliqueMs);
        Serial.println("CALIBRACAO PARADA LOCALMENTE");
        bool estadoConfirmado = enviarCalibracaoParaFirebaseConfirmado();
        if (!paradaValida) {
            Serial.println("ATENCAO: ENSAIO DE CALIBRACAO INVALIDO");
            Serial.println(calibracaoErro);
        }
        if (estadoConfirmado) {
            String caminho = base + "/calibracao/parar";
            if (Firebase.RTDB.setBool(&fbdo, caminho.c_str(), false)) {
                Serial.println("CALIBRACAO ENCERRADA E CONFIRMADA NO FIREBASE");
            } else {
                ultimoErroFirebase = "Limpar comando calibracao parar: " + fbdo.errorReason();
                Serial.println(ultimoErroFirebase);
            }
        } else {
            Serial.println("ATENCAO: a calibracao parou no ESP, mas o Firebase nao confirmou");
            Serial.println("O comando PARAR permanecera true para nova tentativa");
        }
    } else if (comandoCalibrarIniciar) {
        String caminho = base + "/calibracao/iniciar";
        Serial.println("COMANDO RECEBIDO: INICIAR CALIBRACAO");
        if (Firebase.RTDB.setBool(&fbdo, caminho.c_str(), false)) {
            bool iniciou = iniciarCalibracao(comandoInicioCliqueMs);
            if (enviarCalibracaoParaFirebaseConfirmado()) {
                if (iniciou) {
                    Serial.println("CALIBRACAO INICIADA E CONFIRMADA NO FIREBASE");
                } else {
                    Serial.println("CALIBRACAO REJEITADA E INFORMADA AO FIREBASE");
                }
            } else {
                Serial.println(
                    "Firebase ainda nao confirmou; o estado sera reenviado quando possivel");
            }
        } else {
            ultimoErroFirebase = "Confirmacao calibracao iniciar: " + fbdo.errorReason();
            Serial.println(ultimoErroFirebase);
        }
    }
    if (comandoReiniciar) {
        String caminho = base + "/reiniciar";
        if (Firebase.RTDB.setBool(&fbdo, caminho.c_str(), false)) {
            Serial.println("REINICIO REMOTO");
            salvarDados();
            delay(300);
            esp_restart();
        } else {
            ultimoErroFirebase = "Confirmacao reiniciar: " + fbdo.errorReason();
            Serial.println(ultimoErroFirebase);
        }
    }
}

// Envia um histórico por chamada e mantém a pendência se o Firebase não confirmar a gravação.
void tentarEnviarUmHistoricoPendente() {
    if (!Firebase.ready() || WiFi.status() != WL_CONNECTED) {
        return;
    }
    String base = "/pavilhoes/" + String(ID_PAVILHAO);
    if (pendenteHistorico24h) {
        FirebaseJson jsonHist;
        for (int i = 0; i < 24; i++) {
            int inicio = (lastHour - i - 1 + 24) % 24;
            int fim = (inicio + 1) % 24;
            char chave[24];
            sprintf(chave, "%02d:00 - %02d:00", inicio, fim);
            jsonHist.set(chave, volumeHora[i]);
        }
        String caminho = base + "/historico24h";
        if (Firebase.RTDB.setJSON(&fbdo, caminho.c_str(), &jsonHist)) {
            pendenteHistorico24h = false;
            preferences.putBool("pend24", false);
            Serial.println("Historico 24h confirmado no Firebase");
        } else {
            ultimoErroFirebase = "Historico 24h: " + fbdo.errorReason();
            Serial.println(ultimoErroFirebase);
        }
        return;
    }
    if (pendenteHistorico7d) {
        FirebaseJson jsonHist;
        String nomesDias[7] = {"Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sab"};
        for (int i = 0; i < 7; i++) {
            int diaReal = (7 + (lastDay - i - 1)) % 7;
            jsonHist.set(nomesDias[diaReal], volumeDia[i]);
        }
        String caminho = base + "/historico7dias";
        if (Firebase.RTDB.setJSON(&fbdo, caminho.c_str(), &jsonHist)) {
            pendenteHistorico7d = false;
            preferences.putBool("pend7d", false);
            Serial.println("Historico 7 dias confirmado no Firebase");
        } else {
            ultimoErroFirebase = "Historico 7 dias: " + fbdo.errorReason();
            Serial.println(ultimoErroFirebase);
        }
        return;
    }
    if (pendenteHistoricoSemanas) {
        FirebaseJson jsonHist;
        jsonHist.set("Última semana", volumeSemana[0]);
        jsonHist.set("2 semanas atrás", volumeSemana[1]);
        jsonHist.set("3 semanas atrás", volumeSemana[2]);
        jsonHist.set("4 semanas atrás", volumeSemana[3]);
        String caminho = base + "/historico4semanas";
        if (Firebase.RTDB.setJSON(&fbdo, caminho.c_str(), &jsonHist)) {
            pendenteHistoricoSemanas = false;
            preferences.putBool("pendSem", false);
            Serial.println("Historico semanal confirmado no Firebase");
        } else {
            ultimoErroFirebase = "Historico semanas: " + fbdo.errorReason();
            Serial.println(ultimoErroFirebase);
        }
        return;
    }
    if (pendenteHistoricoMeses) {
        FirebaseJson jsonHist;
        String nomesMeses[12] = {"Jan", "Fev", "Mar", "Abr", "Mai", "Jun",
                                 "Jul", "Ago", "Set", "Out", "Nov", "Dez"};
        for (int i = 0; i < 12; i++) {
            int indice = (lastMonth - i - 1 + 12) % 12;
            jsonHist.set(nomesMeses[indice], volumeMes[i]);
        }
        String caminho = base + "/historicoMes";
        if (Firebase.RTDB.setJSON(&fbdo, caminho.c_str(), &jsonHist)) {
            pendenteHistoricoMeses = false;
            preferences.putBool("pendMes", false);
            Serial.println("Historico mensal confirmado no Firebase");
        } else {
            ultimoErroFirebase = "Historico meses: " + fbdo.errorReason();
            Serial.println(ultimoErroFirebase);
        }
        return;
    }
    if (pendenteHistoricoAnos) {
        FirebaseJson jsonHist;
        int anoAtual = 1900 + lastYear;
        for (int i = 0; i < 5; i++) {
            jsonHist.set(String(anoAtual - i - 1), volumeAno[i]);
        }
        String caminho = base + "/historicoAno";
        if (Firebase.RTDB.setJSON(&fbdo, caminho.c_str(), &jsonHist)) {
            pendenteHistoricoAnos = false;
            preferences.putBool("pendAno", false);
            Serial.println("Historico anual confirmado no Firebase");
        } else {
            ultimoErroFirebase = "Historico anos: " + fbdo.errorReason();
            Serial.println(ultimoErroFirebase);
        }
        return;
    }
}

// Atualiza apenas dados atuais e diagnóstico via updateNode para não sobrescrever os históricos já gravados.
void enviarDadosParaFirebase() {
    if (!Firebase.ready() || WiFi.status() != WL_CONNECTED) {
        if (WiFi.status() != WL_CONNECTED) {
            ultimoErroFirebase = "WiFi desconectado";
        } else {
            ultimoErroFirebase = "Firebase nao esta pronto";
        }
        return;
    }
    time_t agora = horarioValido() ? time(nullptr) : 0;
    if (agora > 0) {
        atualizarDiagnosticoGap(agora);
    }
    unsigned long agoraEnvioMs = millis();
    unsigned long intervaloEnvioMs = agoraEnvioMs - instanteUltimoEnvioFirebase;

    // A vazão publicada usa o intervalo entre envios confirmados, que pode ultrapassar um minuto.
    float volumeDesdeUltimoEnvio = totalVolumeLiters - volumeUltimoEnvioFirebase;
    if (intervaloEnvioMs > 0 && volumeDesdeUltimoEnvio >= 0.0f) {
        vazaoIntervaloFirebase = volumeDesdeUltimoEnvio * 60000.0f / intervaloEnvioMs;
    } else {
        vazaoIntervaloFirebase = 0.0f;
    }
    FirebaseJson json;
    json.set("vazaoAtual", vazaoIntervaloFirebase);
    json.set("vazaoInstantanea", flowRate);
    json.set("frequenciaBrutaHz", frequenciaBrutaHz);
    json.set("frequenciaMedia10sHz", frequenciaMedia10s);
    json.set("frequenciaPeriodoHz", frequenciaPeriodoHz);
    json.set("periodoMedianoMs", periodoMedianoMs);
    json.set("metodoMedicao", usandoMetodoPeriodo ? "PERIODO_ENTRE_PULSOS" : "CONTAGEM_NA_JANELA");
    json.set("total", totalVolumeLiters);
    json.set("horaAtual", volumeThisHour);
    json.set("diaAtual", volumeThisDay);
    json.set("semanaAtual", volumeThisWeek);
    json.set("mesAtual", volumeThisMonth);
    json.set("anoAtual", volumeThisYear);
    struct tm timeinfo;
    if (getLocalTime(&timeinfo)) {
        char dataStr[11];
        char horaStr[9];
        strftime(dataStr, sizeof(dataStr), "%Y-%m-%d", &timeinfo);
        strftime(horaStr, sizeof(horaStr), "%H:%M:%S", &timeinfo);
        json.set("ultimaAtualizacao/data", dataStr);
        json.set("ultimaAtualizacao/hora", horaStr);
        json.set("ultimaAtualizacao/timestamp", (long)time(nullptr));
    }
    json.set("diagnostico/status", "ONLINE");
    json.set("diagnostico/uptimeSegundos", (double)(millis() / 1000UL));
    json.set("diagnostico/wifiRSSI", WiFi.RSSI());
    json.set("diagnostico/memoriaLivreBytes", (double)esp_get_free_heap_size());
    json.set("diagnostico/memoriaMinimaLivreBytes", (double)esp_get_minimum_free_heap_size());
    json.set("diagnostico/motivoUltimoReset", motivoUltimoReset);
    json.set("diagnostico/explicacaoUltimoReset", explicacaoMotivoReset(esp_reset_reason()));
    json.set("diagnostico/contadorBoots", (double)contadorBoots);
    json.set("diagnostico/contadorQuedasWifi", (double)contadorQuedasWifi);
    json.set("diagnostico/firebaseAuth", firebaseAuthOk ? "OK" : "SEM_AUTH");
    json.set("diagnostico/ultimoErroFirebase", ultimoErroFirebase);
    json.set("diagnostico/ultimoGap/segundos", ultimoGapSegundos);
    json.set("diagnostico/ultimoGap/volumeMedido", ultimoGapVolume);
    json.set("diagnostico/ultimoGap/medicaoConfiavel", ultimoGapMedicaoConfiavel);
    json.set("diagnostico/ultimoGap/inicioTimestamp", (long)ultimoGapInicio);
    json.set("diagnostico/ultimoGap/fimTimestamp", (long)ultimoGapFim);
    json.set("diagnostico/ultimoGap/causaProvavel", ultimoGapCausa);
    json.set("diagnostico/ultimoGap/evidencia", evidenciaUltimoGap);
    float vazaoMediaGap = 0;
    if (ultimoGapSegundos > 0) {
        vazaoMediaGap = ultimoGapVolume / (ultimoGapSegundos / 60.0);
    }
    json.set("diagnostico/ultimoGap/vazaoMediaLmin", vazaoMediaGap);
    String caminho = "/pavilhoes/" + String(ID_PAVILHAO);
    if (Firebase.RTDB.updateNode(&fbdo, caminho.c_str(), &json)) {
        volumeUltimoEnvioFirebase = totalVolumeLiters;
        instanteUltimoEnvioFirebase = agoraEnvioMs;
        Serial.println("Firebase atualizado (dados atuais)");
        ultimoErroFirebase = "Nenhum";
        if (agora > 0) {
            ultimoFirebaseOkTimestamp = agora;
            totalNoUltimoFirebaseOk = totalVolumeLiters;
        }
        houveQuedaWifiDesdeUltimoFirebase = false;
        tentarEnviarUmHistoricoPendente();
    } else {
        ultimoErroFirebase = fbdo.errorReason();
        Serial.print("Erro Firebase: ");
        Serial.println(ultimoErroFirebase);
    }
}

void setup() {
    Serial.begin(115200);

    // O nível alto é definido pelo circuito externo ao GPIO, sem habilitar o pull-up da placa.
    pinMode(SENSOR_PIN, INPUT);
    attachInterrupt(digitalPinToInterrupt(SENSOR_PIN), pulseCounter, RISING);
    preferences.begin("dados", false);
    carregarDados();
    volumeNoUltimoSalvamento = totalVolumeLiters;
    volumeUltimoEnvioFirebase = totalVolumeLiters;
    instanteUltimoEnvioFirebase = millis();
    motivoUltimoReset = textoMotivoReset(esp_reset_reason());
    contadorBoots++;
    preferences.putUInt("boots", contadorBoots);
    Serial.print("Ultimo reset: ");
    Serial.println(motivoUltimoReset);
    configurarWatchdog();
    WiFi.begin(ssid, password);
    Serial.print("Conectando ao WiFi");
    int tentativas = 0;
    while (WiFi.status() != WL_CONNECTED && tentativas < 20) {
        delay(500);
        Serial.print(".");
        tentativas++;
    }
    if (WiFi.status() == WL_CONNECTED) {
        Serial.println("\nWiFi conectado");
        Serial.print("IP: ");
        Serial.println(WiFi.localIP());
    } else {
        Serial.println("\nWiFi ainda nao conectado");
    }
    wifiStatusAnterior = WiFi.status();
    configTime(gmtOffset_sec, daylightOffset_sec, ntpServer);
    struct tm timeinfo;
    bool horaOk = false;
    for (int i = 0; i < 20; i++) {
        if (getLocalTime(&timeinfo)) {
            horaOk = true;
            break;
        }
        delay(1000);
    }
    if (horaOk) {
        bootTimestamp = time(nullptr) - (millis() / 1000UL);
        reconciliarPeriodosAposBoot();
    } else {
        horaAindaNaoSincronizada = true;
    }
    config.api_key = API_KEY;
    config.database_url = DATABASE_URL;
    if (Firebase.signUp(&config, &auth, "", "")) {
        firebaseAuthOk = true;
        Serial.println("Autenticacao Firebase OK");
    } else {
        firebaseAuthOk = false;
        Serial.print("Erro autenticacao Firebase: ");
        Serial.println(config.signer.signupError.message.c_str());
    }
    config.token_status_callback = tokenStatusCallback;
    // Reserva buffers TLS (BearSSL) para reduzir erros de handshake/memória na comunicação HTTPS.
    fbdo.setBSSLBufferSize(4096, 1024);
    fbdo.setResponseSize(2048);
    Firebase.begin(&config, &auth);
    Firebase.reconnectWiFi(true);
    previousMillis = millis();
    lastSaveTime = millis();
}

void loop() {
    unsigned long currentMillis = millis();
    // Alimenta o Watchdog a cada iteração do loop principal.
    if (watchdogConfigurado) {
        esp_task_wdt_reset();
    }
    wl_status_t statusAtual = WiFi.status();
    if (statusAtual != wifiStatusAnterior) {
        if (wifiStatusAnterior == WL_CONNECTED && statusAtual != WL_CONNECTED) {
            contadorQuedasWifi++;
            houveQuedaWifiDesdeUltimoFirebase = true;
            if (horarioValido()) {
                ultimaQuedaWifiTimestamp = time(nullptr);
            }
            Serial.println("DIAGNOSTICO: WiFi caiu");
        }
        if (statusAtual == WL_CONNECTED && wifiStatusAnterior != WL_CONNECTED) {
            if (horarioValido()) {
                ultimaReconexaoWifiTimestamp = time(nullptr);
            }
            Serial.println("DIAGNOSTICO: WiFi voltou");
        }
        wifiStatusAnterior = statusAtual;
    }
    if (WiFi.status() != WL_CONNECTED && currentMillis - ultimaTentativaWifi >= 15000) {
        WiFi.begin(ssid, password);
        ultimaTentativaWifi = currentMillis;
    }
    if (horaAindaNaoSincronizada && currentMillis - ultimaTentativaNTP >= 10000) {
        struct tm timeinfo;
        if (getLocalTime(&timeinfo)) {
            horaAindaNaoSincronizada = false;
            bootTimestamp = time(nullptr) - (millis() / 1000UL);
            reconciliarPeriodosAposBoot();
        }
        ultimaTentativaNTP = currentMillis;
    }
    if (currentMillis - lastCommandCheck >= COMMAND_INTERVAL) {
        processarComandosFirebase();
        lastCommandCheck = currentMillis;
    }
    if (currentMillis - previousMillis >= 1000) {
        uint32_t count;
        int64_t ultimoPulsoLocal;
        uint32_t periodosLocais[N_PERIODOS];
        int qtdPeriodos;
        portENTER_CRITICAL(&pulseMux);
        // Copia e zera o contador na mesma seção crítica para preservar os pulsos na passagem de uma janela para a seguinte.
        count = pulseCount;
        pulseCount = 0;
        ultimoPulsoLocal = ultimoPulsoUsISR;
        qtdPeriodos = periodoQuantidadeISR;
        for (int i = 0; i < qtdPeriodos; i++) {
            periodosLocais[i] = periodosPulsoUsISR[i];
        }
        portEXIT_CRITICAL(&pulseMux);
        unsigned long elapsed = currentMillis - previousMillis;
        previousMillis = currentMillis;
        ultimoIntervaloSensorMs = elapsed;
        pulsosUltimoIntervalo = count;
        frequenciaBrutaHz = (elapsed > 0) ? (count * 1000.0f / elapsed) : 0;
        janela10Pulsos[janela10Indice] = count;
        janela10Ms[janela10Indice] = elapsed;
        janela10Indice = (janela10Indice + 1) % 10;
        if (janela10Quantidade < 10) {
            janela10Quantidade++;
        }

        // Pondera as janelas pela duração real, somando os pulsos e os tempos.
        uint32_t somaPulsos10 = 0;
        uint32_t somaMs10 = 0;
        for (int n = 0; n < janela10Quantidade; n++) {
            int idx = (janela10Indice - 1 - n + 10) % 10;
            somaPulsos10 += janela10Pulsos[idx];
            somaMs10 += janela10Ms[idx];
            if (somaMs10 >= 10000)
                break;
        }
        frequenciaMedia10s = (somaMs10 > 0) ? (somaPulsos10 * 1000.0f / somaMs10) : 0;
        // Usa a mediana de até cinco intervalos entre pulsos para reduzir a influência de um intervalo isolado muito curto ou longo.
        uint32_t medianaUs = calcularMediana(periodosLocais, qtdPeriodos);
        periodoMedianoMs = medianaUs / 1000.0f;
        frequenciaPeriodoHz = 0;
        if (medianaUs > 0 && ultimoPulsoLocal > 0) {
            int64_t agoraUs = esp_timer_get_time();
            uint64_t idadePulsoUs = agoraUs - ultimoPulsoLocal;

            // A estimativa expira após três períodos medianos, com limites de 2 e 15 s.
            uint64_t timeoutUs = (uint64_t)medianaUs * 3ULL;
            if (timeoutUs < 2000000ULL) {
                timeoutUs = 2000000ULL;
            }
            if (timeoutUs > 15000000ULL) {
                timeoutUs = 15000000ULL;
            }
            if (idadePulsoUs <= timeoutUs) {
                frequenciaPeriodoHz = 1000000.0f / medianaUs;
            }
        }
        // Abaixo de 1,5 Hz, poucos pulsos entram na janela. Se houver um período válido, ele passa a estimar a frequência.
        bool baixaFrequencia =
            (frequenciaMedia10s > 0 && frequenciaMedia10s < FREQ_TRANSICAO_PERIODO_HZ);
        if ((baixaFrequencia || frequenciaMedia10s == 0) && frequenciaPeriodoHz > 0) {
            frequenciaUsadaHz = frequenciaPeriodoHz;
            usandoMetodoPeriodo = true;
        } else {
            frequenciaUsadaHz = (frequenciaMedia10s > 0) ? frequenciaMedia10s : frequenciaBrutaHz;
            usandoMetodoPeriodo = false;
        }

        // A consulta de K prioriza a média por contagem, inclusive quando a vazão usa o período.
        float frequenciaParaK = (frequenciaMedia10s > 0) ? frequenciaMedia10s : frequenciaUsadaHz;
        fatorKAtual = calcularFatorK(frequenciaParaK);
        flowRate = (frequenciaUsadaHz < 0.0001) ? 0 : (frequenciaUsadaHz / fatorKAtual);

        // Apenas pulsos contados nesta janela acrescentam volume.
        // Como K está em Hz/(L/min), 60 × K dá pulsos por litro. Dividir a contagem por esse valor dá o volume em litros.
        float volumeNoPeriodo = count / (60.0f * fatorKAtual);
        totalVolumeLiters += volumeNoPeriodo;
        volumeThisHour += volumeNoPeriodo;
        volumeThisDay += volumeNoPeriodo;
        volumeThisWeek += volumeNoPeriodo;
        volumeThisMonth += volumeNoPeriodo;
        volumeThisYear += volumeNoPeriodo;
        // Guarda o volume e a duração de cada janela para calcular a vazão média recente, inclusive quando as janelas têm durações diferentes.
        janela60Volume[janela60Indice] = volumeNoPeriodo;
        janela60Ms[janela60Indice] = elapsed;
        janela60Indice = (janela60Indice + 1) % 60;
        if (janela60Quantidade < 60) {
            janela60Quantidade++;
        }
        double somaVolume60 = 0.0;
        uint64_t somaMs60 = 0;
        uint64_t tempoRestanteMs = 60000ULL;
        for (int n = 0; n < janela60Quantidade && tempoRestanteMs > 0; n++) {
            int idx = (janela60Indice - 1 - n + 60) % 60;
            uint32_t janelaMs = janela60Ms[idx];
            if (janelaMs == 0) {
                continue;
            }
            uint32_t usarMs = (tempoRestanteMs < janelaMs) ? (uint32_t)tempoRestanteMs : janelaMs;
            somaVolume60 += (double)janela60Volume[idx] * (double)usarMs / (double)janelaMs;
            somaMs60 += usarMs;
            tempoRestanteMs -= usarMs;
        }
        if (somaMs60 > 0) {
            flowRateMedia = (float)(somaVolume60 * 60000.0 / (double)somaMs60);
        } else {
            flowRateMedia = 0;
        }
        if (calibracaoAtiva) {
            uint64_t totalAbsolutoAgora;
            portENTER_CRITICAL(&pulseMux);
            totalAbsolutoAgora = contadorPulsosAbsoluto;
            portEXIT_CRITICAL(&pulseMux);
            if (totalAbsolutoAgora >= calibracaoContadorInicio) {
                calibracaoPulsosTotal = totalAbsolutoAgora - calibracaoContadorInicio;
            }
            calibracaoAmostras++;
            calibracaoFreqAtual = frequenciaBrutaHz;
            if (count > 0) {
                if (calibracaoAmostrasComPulso == 0) {
                    calibracaoFreqMin = frequenciaBrutaHz;
                    calibracaoFreqMax = frequenciaBrutaHz;
                } else {
                    if (frequenciaBrutaHz < calibracaoFreqMin) {
                        calibracaoFreqMin = frequenciaBrutaHz;
                    }
                    if (frequenciaBrutaHz > calibracaoFreqMax) {
                        calibracaoFreqMax = frequenciaBrutaHz;
                    }
                }
                calibracaoAmostrasComPulso++;
            } else {
                calibracaoIntervalosSemPulso++;
                calibracaoTempoSemPulsoMs += elapsed;
            }
        }
    }
    if (calibracaoAtiva &&
        currentMillis - lastCalibrationFirebaseUpdate >= CALIB_FIREBASE_INTERVAL) {
        enviarCalibracaoParaFirebase();
        lastCalibrationFirebaseUpdate = currentMillis;
    }
    if (currentMillis - lastSerialPrint >= 1000) {
        lastSerialPrint = currentMillis;
        Serial.print("Pulsos: ");
        Serial.print(pulsosUltimoIntervalo);
        Serial.print(" | Janela: ");
        Serial.print(ultimoIntervaloSensorMs);
        Serial.print(" ms | FreqJanela: ");
        Serial.print(frequenciaBrutaHz, 3);
        Serial.print(" Hz | Freq10s: ");
        Serial.print(frequenciaMedia10s, 3);
        Serial.print(" Hz | Periodo: ");
        Serial.print(periodoMedianoMs, 2);
        Serial.print(" ms | FreqPeriodo: ");
        Serial.print(frequenciaPeriodoHz, 3);
        Serial.print(" Hz | Metodo: ");
        Serial.print(usandoMetodoPeriodo ? "PERIODO" : "CONTAGEM");
        Serial.print(" | Vazao10s: ");
        Serial.print(flowRate, 3);
        Serial.print(" L/min | Media60s: ");
        Serial.print(flowRateMedia, 3);
        Serial.print(" L/min | K: ");
        Serial.print(fatorKAtual, 4);
        Serial.print(" | Total: ");
        Serial.print(totalVolumeLiters, 2);
        Serial.println(" L");
    }
    float volumeDesdeUltimoSalvamento = totalVolumeLiters - volumeNoUltimoSalvamento;
    if (volumeDesdeUltimoSalvamento < 0.0f) {
        volumeDesdeUltimoSalvamento = 0.0f;
    }

    // Neste trecho, grava ao acumular 7 L ou após 10 min se houve consumo, evitando escrever na memória a cada pulso.
    bool passou10Min = (currentMillis - lastSaveTime >= INTERVALO_SALVAR_FLASH);
    bool acumulou7Litros = (volumeDesdeUltimoSalvamento >= DELTA_VOLUME_SALVAR);
    bool houveConsumo = (volumeDesdeUltimoSalvamento > 0.0001f);
    if (acumulou7Litros || (passou10Min && houveConsumo)) {
        salvarDados();
    } else if (passou10Min && !houveConsumo) {
        lastSaveTime = currentMillis;
    }
    if (currentMillis - lastFirebaseUpdate >= FIREBASE_INTERVAL) {
        enviarDadosParaFirebase();
        lastFirebaseUpdate = millis();
    }
    struct tm timeinfo;
    if (getLocalTime(&timeinfo)) {
        // A semana fecha na passagem de sábado para domingo. Ao fechar um período, o acumulado passa para o histórico.
        bool virouSemana = (timeinfo.tm_wday == 0 && lastDay == 6);
        if (timeinfo.tm_hour != lastHour) {
            for (int i = 23; i > 0; i--) {
                volumeHora[i] = volumeHora[i - 1];
            }
            volumeHora[0] = volumeThisHour;
            volumeThisHour = 0;
            lastHour = timeinfo.tm_hour;
            pendenteHistorico24h = true;
            salvarDados();
        }
        if (timeinfo.tm_wday != lastDay) {
            for (int i = 6; i > 0; i--) {
                volumeDia[i] = volumeDia[i - 1];
            }
            volumeDia[0] = volumeThisDay;
            volumeThisDay = 0;
            lastDay = timeinfo.tm_wday;
            pendenteHistorico7d = true;
            salvarDados();
        }
        if (virouSemana) {
            for (int i = 7; i > 0; i--) {
                volumeSemana[i] = volumeSemana[i - 1];
            }
            volumeSemana[0] = volumeThisWeek;
            volumeThisWeek = 0;
            pendenteHistoricoSemanas = true;
            salvarDados();
        }
        if (timeinfo.tm_mon != lastMonth) {
            for (int i = 11; i > 0; i--) {
                volumeMes[i] = volumeMes[i - 1];
            }
            volumeMes[0] = volumeThisMonth;
            volumeThisMonth = 0;
            lastMonth = timeinfo.tm_mon;
            pendenteHistoricoMeses = true;
            salvarDados();
        }
        if (timeinfo.tm_year != lastYear) {
            for (int i = 4; i > 0; i--) {
                volumeAno[i] = volumeAno[i - 1];
            }
            volumeAno[0] = volumeThisYear;
            volumeThisYear = 0;
            lastYear = timeinfo.tm_year;
            pendenteHistoricoAnos = true;
            salvarDados();
        }
    }
}
