const FIREBASE_URL = "https://vazao-ufrb-default-rtdb.firebaseio.com";
const EMAIL_DESTINO = "sistemamonitoramento26@gmail.com";

function verificarVazamentosUFRB() {
  const pavilhoes = lerFirebase("/pavilhoes.json");
  const configuracoes = lerFirebase("/configuracoes.json");

  if (!pavilhoes || typeof pavilhoes !== "object") return;

  const propriedades = PropertiesService.getScriptProperties();
  const memoria = JSON.parse(propriedades.getProperty("memoriaAlertas") || "{}");
  const agoraSegundos = Math.floor(Date.now() / 1000);

  const salvarMemoria = () => {
    propriedades.setProperty("memoriaAlertas", JSON.stringify(memoria));
  };

  const enviarAlerta = (chave, assunto, mensagem) => {
    if (MailApp.getRemainingDailyQuota() <= 0) {
      console.error("Cota diária de e-mails esgotada.");
      return;
    }

    try {
      MailApp.sendEmail(EMAIL_DESTINO, assunto, mensagem, {
        name: "Sistema Monitoramento UFRB"
      });
      memoria[chave] = true;
      salvarMemoria();
      Utilities.sleep(1000);
    } catch (erro) {
      console.error(`Erro ao enviar (${chave}): ${erro.message}`);
    }
  };

  for (const pav in pavilhoes) {
    const dados = pavilhoes[pav];
    if (!dados || typeof dados !== "object") continue;

    // 1. ALERTA DE QUEDA / INATIVIDADE (OFFLINE)
    const timestampESP = Number(dados.ultimaAtualizacao ? dados.ultimaAtualizacao.timestamp : 0);

    if (timestampESP > 0) {
      const inatividadeSegundos = agoraSegundos - timestampESP;
      const limitesQueda = [
        { id: "1H", segundos: 3600, nome: "1 Hora" },
        { id: "24H", segundos: 86400, nome: "24 Horas" },
        { id: "7D", segundos: 604800, nome: "7 Dias" }
      ];

      for (const nivel of limitesQueda) {
        const chaveQueda = `${pav}-OFFLINE-${nivel.id}`;

        if (inatividadeSegundos >= nivel.segundos) {
          if (!memoria[chaveQueda]) {
            const assunto = `⚠️ QUEDA DE SINAL: ${pav} offline há ${nivel.nome}`;
            const mensagem = `Atenção Roberto,\n\nO sistema parou de receber dados de vazão do equipamento.\n\n📍 Local: ${pav}\n⏳ Tempo sem enviar dados: Mais de ${nivel.nome}\n\nVerifique se houve queda de energia elétrica no local ou se a rede Wi-Fi da UFRB desconectou o ESP32.\n\nAcesse o painel: https://vazao-ufrb.web.app/`;
            enviarAlerta(chaveQueda, assunto, mensagem);
          }
        } else if (memoria[chaveQueda]) {
          memoria[chaveQueda] = false;
          salvarMemoria();
        }
      }
    }

    // 2. ALERTA DE CONSUMO ESTOURADO
    const config = configuracoes ? configuracoes[pav] : null;
    if (!config || typeof config !== "object") continue;

    const periodos = [
      { tipo: "DIÁRIO", consumo: Number(dados.diaAtual) || 0, limite: Number(config.limiteDia) || 0 },
      { tipo: "SEMANAL", consumo: Number(dados.semanaAtual) || 0, limite: Number(config.limiteSemana) || 0 },
      { tipo: "MENSAL", consumo: Number(dados.mesAtual) || 0, limite: Number(config.limiteMes) || 0 }
    ];

    for (const periodo of periodos) {
      const chaveConsumo = `${pav}-${periodo.tipo}`;

      if (periodo.limite <= 0 || periodo.consumo < periodo.limite) {
        if (memoria[chaveConsumo]) {
          memoria[chaveConsumo] = false;
          salvarMemoria();
        }
        continue;
      }

      if (memoria[chaveConsumo]) continue;

      const assunto = `🚨 ALERTA ${periodo.tipo}: ${pav} ultrapassou a meta!`;
      const mensagem = `O sistema detectou um consumo crítico de água.\n\n📍 Local: ${pav}\n⚠️ Limite Estourado: ${periodo.tipo}\n\n💧 Consumo Atual: ${periodo.consumo.toFixed(2)} Litros\n🎯 Limite Máximo: ${periodo.limite.toFixed(2)} Litros\n\nAcesse o painel: https://vazao-ufrb.web.app/`;
      enviarAlerta(chaveConsumo, assunto, mensagem);
    }
  }
}

function lerFirebase(caminho) {
  const response = UrlFetchApp.fetch(FIREBASE_URL + caminho, { muteHttpExceptions: true });
  const status = response.getResponseCode();
  const texto = response.getContentText();

  if (status !== 200) {
    throw new Error(`Firebase retornou HTTP ${status} em ${caminho}: ${texto}`);
  }

  const json = JSON.parse(texto);
  if (json && json.error) {
    throw new Error(`Erro de permissão no Firebase (${caminho}): ${json.error}`);
  }

  return json;
}

function resetarMemoriaAlertas() {
  PropertiesService.getScriptProperties().deleteProperty("memoriaAlertas");
  console.log("Memória de alertas limpa.");
}