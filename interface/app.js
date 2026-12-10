const firebaseConfig = {
  apiKey: "AIzaSyCQKjn2C_SfZWI1fNmWESMxHduDHfHvxn8",
  authDomain: "vazao-ufrb.firebaseapp.com",
  databaseURL: "https://vazao-ufrb-default-rtdb.firebaseio.com",
  projectId: "vazao-ufrb",
  storageBucket: "vazao-ufrb.firebasestorage.app",
  messagingSenderId: "25154852893",
  appId: "1:25154852893:web:ffbc58387352d090a24ef4"
};
firebase.initializeApp(firebaseConfig);
const db = firebase.database(); // O horário do clique permite ao ESP32 recuperar a contagem apesar do atraso da rede.
let offsetServidorFirebaseMs = 0;
let offsetServidorFirebaseDisponivel = false;
db.ref(".info/serverTimeOffset").on("value", snapshot => {
  const offset = Number(snapshot.val());
  if (Number.isFinite(offset)) {
    offsetServidorFirebaseMs = offset;
    offsetServidorFirebaseDisponivel = true;
  }
}, erro => {
  console.warn("Não foi possível obter serverTimeOffset:", erro.message);
});
function horarioCliqueFirebaseMs() {
  return Math.round(Date.now() + offsetServidorFirebaseMs);
}
let calibracaoVisualPavilhao = null;
let calibracaoVisualInicioMs = 0;
let calibracaoVisualFimMs = 0;
let calibracaoVisualRodando = false;
let intervaloCronometroCalibracao = null;
function atualizarCronometroCalibracaoVisual() {
  if (!calibracaoVisualPavilhao) {
    return;
  }
  if (pavilhaoAberto !== calibracaoVisualPavilhao) {
    return;
  }
  const elemento = document.getElementById("cal-tempo");
  if (!elemento || calibracaoVisualInicioMs <= 0) {
    return;
  }
  const fim = calibracaoVisualRodando ? horarioCliqueFirebaseMs() : calibracaoVisualFimMs;
  if (fim <= calibracaoVisualInicioMs) {
    elemento.innerText = "0.0s";
    return;
  }
  const segundos = (fim - calibracaoVisualInicioMs) / 1000;
  elemento.innerText = `${segundos.toFixed(1)}s`;
}
function iniciarCronometroCalibracaoVisual(pavilhao, instanteInicioMs) {
  calibracaoVisualPavilhao = pavilhao;
  calibracaoVisualInicioMs = instanteInicioMs;
  calibracaoVisualFimMs = 0;
  calibracaoVisualRodando = true;
  if (intervaloCronometroCalibracao) {
    clearInterval(intervaloCronometroCalibracao);
  }
  atualizarCronometroCalibracaoVisual();
  intervaloCronometroCalibracao = setInterval(atualizarCronometroCalibracaoVisual, 100);
}
function pararCronometroCalibracaoVisual(pavilhao, instanteFimMs) {
  if (calibracaoVisualPavilhao !== pavilhao || calibracaoVisualInicioMs <= 0) {
    return;
  }
  calibracaoVisualFimMs = instanteFimMs;
  calibracaoVisualRodando = false;
  if (intervaloCronometroCalibracao) {
    clearInterval(intervaloCronometroCalibracao);
    intervaloCronometroCalibracao = null;
  }
  atualizarCronometroCalibracaoVisual();
}
let adminLogado = false;
let dadosGlobais = {};
let configuracoesGlobais = {};
let calibracaoGlobais = {};
let refCalibracaoRealtime = null;
let pavilhaoAberto = null;
let filtroPavilhoesAtual = "todos";
let termoBuscaPavilhao = "";
let comandoCalibracaoPendente = null;
let timeoutCalibracaoPendente = null;
let chartHoras = null;
let chartDias = null;
let chartMeses = null;
let assinaturaGraficoHoras = null;
let assinaturaGraficoDias = null;
let assinaturaGraficoMeses = null;
let alertasEnviados = JSON.parse(localStorage.getItem("memoriaAlertasUFRB")) || {};
const ORDEM_DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sab"];
const ORDEM_MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
function numero(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
function formatarDuracao(segundos) {
  segundos = Math.max(0, Math.floor(numero(segundos)));
  const d = Math.floor(segundos / 86400);
  const h = Math.floor(segundos % 86400 / 3600);
  const m = Math.floor(segundos % 3600 / 60);
  const s = segundos % 60;
  if (d > 0) {
    return `${d}d ${h}h ${m}min`;
  }
  if (h > 0) {
    return `${h}h ${m}min ${s}s`;
  }
  if (m > 0) {
    return `${m}min ${s}s`;
  }
  return `${s}s`;
}
function formatarTimestamp(ts) {
  ts = Number(ts);
  if (!Number.isFinite(ts) || ts <= 0) {
    return "-";
  }
  return new Date(ts * 1000).toLocaleString("pt-BR");
}
function traduzirMotivoReset(motivo) {
  const nomes = {
    POWER_ON: "Ligamento ou retorno da energia",
    RESET_EXTERNO: "Reinicialização manual ou externa",
    SOFTWARE_RESTART: "Reinicialização solicitada pelo sistema",
    TASK_WATCHDOG: "Travamento interno detectado",
    INTERRUPT_WATCHDOG: "Travamento interno detectado",
    OUTRO_WATCHDOG: "Travamento interno detectado",
    "PANIC/EXCECAO": "Erro interno do programa",
    "BROWNOUT/BAIXA_TENSAO": "Queda ou instabilidade na alimentação elétrica",
    DEEP_SLEEP: "Retorno do modo de economia de energia",
    SDIO: "Reinicialização interna do sistema",
    DESCONHECIDO: "Motivo não identificado"
  };
  return nomes[motivo] || "Motivo não identificado";
}
function explicarMotivoReset(motivo) {
  const explicacoes = {
    POWER_ON: "O dispositivo foi ligado ou voltou a funcionar após interrupção da alimentação.",
    RESET_EXTERNO: "O dispositivo recebeu um comando externo de reinicialização, como o botão de reset.",
    SOFTWARE_RESTART: "O próprio sistema solicitou a reinicialização, por exemplo após um comando remoto.",
    TASK_WATCHDOG: "O dispositivo detectou que o programa ficou tempo demais sem responder e reiniciou automaticamente para tentar recuperar o funcionamento.",
    INTERRUPT_WATCHDOG: "O dispositivo detectou um bloqueio interno prolongado e reiniciou automaticamente.",
    OUTRO_WATCHDOG: "O sistema de proteção contra travamentos detectou uma falha e reiniciou o dispositivo.",
    "PANIC/EXCECAO": "O programa encontrou um erro interno grave e o dispositivo reiniciou automaticamente.",
    "BROWNOUT/BAIXA_TENSAO": "A alimentação elétrica ficou abaixo do nível seguro e o dispositivo reiniciou para se proteger.",
    DEEP_SLEEP: "O dispositivo voltou de um modo de economia de energia.",
    SDIO: "O dispositivo registrou uma reinicialização interna do sistema."
  };
  return explicacoes[motivo] || "O dispositivo reiniciou, mas não foi possível identificar o motivo com segurança.";
}
function formatarSinalWifi(rssi) {
  const valor = Number(rssi);
  if (!Number.isFinite(valor)) {
    return "-";
  }
  if (valor >= -60) {
    return `Excelente (${valor} dBm)`;
  }
  if (valor >= -67) {
    return `Bom (${valor} dBm)`;
  }
  if (valor >= -75) {
    return `Razoável (${valor} dBm)`;
  }
  if (valor >= -85) {
    return `Fraco (${valor} dBm)`;
  }
  return `Muito fraco (${valor} dBm)`;
}
const NOMES_VISUAIS_PAVILHOES = {
  "pav-engenharia(cruz-das-almas)": {
    nome: "Pavilhão de Engenharia",
    local: "Cruz das Almas"
  }
};
function formatarNomeHumano(texto) {
  const palavrasPequenas = new Set(["da", "das", "de", "do", "dos", "e"]);
  return String(texto || "").replace(/[-_]+/g, " ").trim().split(/\s+/).filter(Boolean).map((palavra, indice) => {
    const minuscula = palavra.toLocaleLowerCase("pt-BR");
    if (indice > 0 && palavrasPequenas.has(minuscula)) {
      return minuscula;
    }
    if (/^[A-ZÀ-Ü0-9]{2,8}$/.test(palavra) && /[A-ZÀ-Ü]/.test(palavra)) {
      return palavra;
    }
    return minuscula.charAt(0).toLocaleUpperCase("pt-BR") + minuscula.slice(1);
  }).join(" ");
}
function obterInfoVisualPavilhao(chave) {
  const chaveOriginal = String(chave || "").trim();
  const chaveNormalizada = chaveOriginal.toLocaleLowerCase("pt-BR");
  const especial = NOMES_VISUAIS_PAVILHOES[chaveNormalizada];
  if (especial) {
    return {
      nome: especial.nome,
      local: especial.local
    };
  }
  const localEncontrado = chaveOriginal.match(/\(([^)]+)\)/);
  const local = localEncontrado ? formatarNomeHumano(localEncontrado[1]) : "";
  let identificador = chaveOriginal.replace(/\([^)]*\)/g, "").trim();
  identificador = identificador.replace(/^PAV(?:[-_\s]+)?/i, "");
  const nomeBase = formatarNomeHumano(identificador);
  let nomeVisual;
  if (!nomeBase) {
    nomeVisual = "Pavilhão";
  } else if (normalizarBusca(nomeBase) === "engenharia") {
    nomeVisual = "Pavilhão de Engenharia";
  } else {
    nomeVisual = `Pavilhão ${nomeBase}`;
  }
  return {
    nome: nomeVisual,
    local: local
  };
}
function formatarNumeroPainel(valor, casas = 2) {
  return numero(valor).toLocaleString("pt-BR", {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas
  });
}
function escaparHTML(valor) {
  return String(valor ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}
function normalizarBusca(texto) {
  return String(texto || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
}
function calcularStatusPavilhao(nomePavilhao, dados) {
  dados = dados || {};
  const tsContato = numero(dados?.ultimaAtualizacao?.timestamp);
  const idadeContato = tsContato ? Date.now() / 1000 - tsContato : Infinity;
  if (idadeContato > 3600) {
    return {
      tipo: "offline",
      rotulo: "Offline",
      idadeContato: idadeContato,
      temLimite: false,
      percentual: 0,
      periodo: ""
    };
  }
  const configPav = configuracoesGlobais[nomePavilhao] || {};
  const limites = [{
    periodo: "Diário",
    consumo: numero(dados.diaAtual),
    limite: numero(configPav.limiteDia)
  }, {
    periodo: "Semanal",
    consumo: numero(dados.semanaAtual),
    limite: numero(configPav.limiteSemana)
  }, {
    periodo: "Mensal",
    consumo: numero(dados.mesAtual),
    limite: numero(configPav.limiteMes)
  }].filter(item => item.limite > 0);
  if (limites.length === 0) {
    return {
      tipo: "normal",
      rotulo: "Online",
      idadeContato: idadeContato,
      temLimite: false,
      percentual: 0,
      periodo: ""
    };
  }
  limites.forEach(item => {
    item.percentual = item.consumo / item.limite * 100;
  });
  let maiorRisco = limites[0];
  limites.forEach(item => {
    if (item.percentual > maiorRisco.percentual) {
      maiorRisco = item;
    }
  });
  const percentual = maiorRisco.percentual;
  if (percentual >= 100) {
    return {
      tipo: "critico",
      rotulo: "Limite excedido",
      idadeContato: idadeContato,
      temLimite: true,
      percentual: percentual,
      periodo: maiorRisco.periodo
    };
  }
  if (percentual >= 80) {
    return {
      tipo: "atencao",
      rotulo: "Atenção",
      idadeContato: idadeContato,
      temLimite: true,
      percentual: percentual,
      periodo: maiorRisco.periodo
    };
  }
  return {
    tipo: "normal",
    rotulo: "Normal",
    idadeContato: idadeContato,
    temLimite: true,
    percentual: percentual,
    periodo: maiorRisco.periodo
  };
}
firebase.auth().onAuthStateChanged(user => {
  adminLogado = !!user;
  if (adminLogado) {
    ativarListenerCalibracao();
  } else {
    desativarListenerCalibracao();
  }
  atualizarVisibilidadeBotaoZerar();
  if (pavilhaoAberto && pavilhaoAberto !== "GERAL") {
    preencherPainelTecnico(pavilhaoAberto);
    if (adminLogado) {
      carregarPontosCalibracao();
    }
  }
  if (adminLogado) {
    verificarAlertasGlobais();
  }
});
function atualizarVisibilidadeBotaoZerar() {
  const btnZerar = document.getElementById("btn-zerar");
  const btnLoginAdmin = document.getElementById("btn-login-admin");
  const btnExportarTopo = document.getElementById("btn-abrir-exportacao");
  const btnExportarPav = document.getElementById("btn-exportar-pav");
  const painelLimites = document.getElementById("painel-admin-limites");
  const painelTecnico = document.getElementById("painel-tecnico-admin");
  const pavIndividual = pavilhaoAberto !== null && pavilhaoAberto !== "GERAL";
  if (btnExportarTopo) {
    btnExportarTopo.style.display = adminLogado ? "inline-block" : "none";
  }
  if (btnZerar) {
    btnZerar.style.display = adminLogado && pavIndividual ? "block" : "none";
  }
  if (btnExportarPav) {
    btnExportarPav.style.display = adminLogado ? "block" : "none";
  }
  if (painelLimites) {
    painelLimites.style.display = adminLogado && pavIndividual ? "block" : "none";
  }
  if (painelTecnico) {
    painelTecnico.style.display = adminLogado && pavIndividual ? "block" : "none";
  }
  if (btnLoginAdmin) {
    btnLoginAdmin.innerText = adminLogado ? "🔓 Sair (Admin)" : "🔐 Login Admin";
  }
}
function loginAdmin() {
  if (adminLogado) {
    firebase.auth().signOut();
    return;
  }
  const email = prompt("E-mail do administrador:");
  if (!email) {
    return;
  }
  const senha = prompt("Senha:");
  if (!senha) {
    return;
  }
  firebase.auth().signInWithEmailAndPassword(email, senha).then(() => alert("✅ Login de administrador realizado!")).catch(erro => alert("❌ Erro no login: " + erro.message));
}
function dispararAlerta(pav, consumo, limite, tipoLimite) {
  try {
    const sirene = new Audio("https://www.soundjay.com/buttons/sounds/beep-01a.mp3");
    sirene.play().catch(() => console.log("Áudio bloqueado pelo navegador."));
  } catch (e) {}
  const texto = document.getElementById("texto-alerta");
  const modal = document.getElementById("modal-alerta");
  if (texto) {
    const infoVisual = obterInfoVisualPavilhao(pav);
    texto.innerText = `${infoVisual.nome} atingiu ${consumo.toFixed(0)} litros e ultrapassou a meta ${tipoLimite} de ${limite} L!`;
  }
  if (modal) {
    modal.style.display = "block";
  }
}
function verificarAlertasGlobais() {
  if (!adminLogado) {
    return;
  }
  setTimeout(() => {
    const hoje = new Date().toLocaleDateString();
    for (const pav in dadosGlobais) {
      const configPav = configuracoesGlobais[pav];
      const dados = dadosGlobais[pav];
      if (!configPav || !dados) {
        continue;
      }
      const pctDia = configPav.limiteDia ? numero(dados.diaAtual) / numero(configPav.limiteDia) * 100 : 0;
      const pctSemana = configPav.limiteSemana ? numero(dados.semanaAtual) / numero(configPav.limiteSemana) * 100 : 0;
      const pctMes = configPav.limiteMes ? numero(dados.mesAtual) / numero(configPav.limiteMes) * 100 : 0;
      const maxPct = Math.max(pctDia, pctSemana, pctMes);
      if (maxPct < 100) {
        continue;
      }
      let tipoEstouro = "DIÁRIA";
      let limiteEstouro = numero(configPav.limiteDia);
      let consumoEstouro = numero(dados.diaAtual);
      if (maxPct === pctSemana && maxPct > pctDia) {
        tipoEstouro = "SEMANAL";
        limiteEstouro = numero(configPav.limiteSemana);
        consumoEstouro = numero(dados.semanaAtual);
      } else if (maxPct === pctMes && maxPct > Math.max(pctDia, pctSemana)) {
        tipoEstouro = "MENSAL";
        limiteEstouro = numero(configPav.limiteMes);
        consumoEstouro = numero(dados.mesAtual);
      }
      const chaveMemoria = pav + "-" + tipoEstouro;
      if (alertasEnviados[chaveMemoria] !== hoje) {
        alertasEnviados[chaveMemoria] = hoje;
        localStorage.setItem("memoriaAlertasUFRB", JSON.stringify(alertasEnviados));
        dispararAlerta(pav, consumoEstouro, limiteEstouro, tipoEstouro);
      }
    }
  }, 500);
}
const refPavilhoes = db.ref("pavilhoes");
function aplicarAtualizacaoPavilhao(snapshot) {
  const nomePavilhao = snapshot.key;
  if (!nomePavilhao) {
    return;
  }
  dadosGlobais[nomePavilhao] = snapshot.val() || {};
  atualizarTelaPrincipal();
  if (pavilhaoAberto === nomePavilhao || pavilhaoAberto === "GERAL") {
    preencherTelaDetalhes(pavilhaoAberto);
  }
  verificarAlertasGlobais();
}
refPavilhoes.on("child_added", aplicarAtualizacaoPavilhao, erro => console.warn("Falha ao carregar pavilhão:", erro.message));
refPavilhoes.on("child_changed", aplicarAtualizacaoPavilhao, erro => console.warn("Falha ao atualizar pavilhão:", erro.message));
refPavilhoes.on("child_removed", snapshot => {
  const nomePavilhao = snapshot.key;
  if (!nomePavilhao) {
    return;
  }
  delete dadosGlobais[nomePavilhao];
  atualizarTelaPrincipal();
  if (pavilhaoAberto === "GERAL") {
    preencherTelaDetalhes("GERAL");
  }
  verificarAlertasGlobais();
}, erro => console.warn("Falha ao remover pavilhão:", erro.message));
db.ref("configuracoes").on("value", snapshot => {
  configuracoesGlobais = snapshot.val() || {};
  atualizarTelaPrincipal();
  if (pavilhaoAberto) {
    preencherTelaDetalhes(pavilhaoAberto);
  }
  verificarAlertasGlobais();
});
function ativarListenerCalibracao() {
  if (refCalibracaoRealtime) {
    return;
  }
  refCalibracaoRealtime = db.ref("calibracao");
  refCalibracaoRealtime.on("value", snapshot => {
    calibracaoGlobais = snapshot.val() || {};
    if (adminLogado && pavilhaoAberto && pavilhaoAberto !== "GERAL") {
      preencherPainelTecnico(pavilhaoAberto);
    }
    if (!comandoCalibracaoPendente) {
      return;
    }
    const pendente = comandoCalibracaoPendente;
    const pav = pendente.pavilhao;
    const tipo = pendente.tipo;
    const cal = calibracaoGlobais[pav];
    if (!cal) {
      return;
    }
    const resultado = document.getElementById("cal-resultado");
    const timestampEsperado = Number(pendente.instanteCliqueMs);
    const inicioRecebido = Number(cal.inicioCliqueMs || 0);
    const fimRecebido = Number(cal.fimCliqueMs || 0);
    if (cal.valida === false && (tipo === "iniciar" && inicioRecebido === timestampEsperado || tipo === "parar" && fimRecebido === timestampEsperado)) {
      if (resultado) {
        resultado.innerHTML = "<b style='color:#d35400;'>⚠️ ENSAIO INVÁLIDO.</b><br>" + (cal.erro || "O ESP32 rejeitou este ensaio.");
      }
      console.warn("ESP rejeitou a calibração:", cal.erro);
      comandoCalibracaoPendente = null;
      if (timeoutCalibracaoPendente) {
        clearTimeout(timeoutCalibracaoPendente);
        timeoutCalibracaoPendente = null;
      }
      return;
    }
    if (tipo === "iniciar" && cal.ativa === true && inicioRecebido === timestampEsperado) {
      if (resultado) {
        resultado.innerHTML = "<b style='color:green;'>✅ ENSAIO INICIADO E CONFIRMADO PELO ESP32.</b><br>" + `Atraso do comando: ${numero(cal.atrasoInicioMs).toFixed(0)} ms.`;
      }
      console.log("ESP confirmou início da calibração.", {
        inicioCliqueMs: inicioRecebido,
        atrasoInicioMs: cal.atrasoInicioMs
      });
      comandoCalibracaoPendente = null;
      if (timeoutCalibracaoPendente) {
        clearTimeout(timeoutCalibracaoPendente);
        timeoutCalibracaoPendente = null;
      }
      return;
    }
    if (tipo === "parar" && cal.ativa === false && fimRecebido === timestampEsperado) {
      if (resultado) {
        resultado.innerHTML = "<b style='color:green;'>✅ ENSAIO ENCERRADO E CONFIRMADO PELO ESP32.</b><br>" + `Pulsos entre os dois cliques: <b>${Math.round(numero(cal.pulsosTotais))}</b><br>` + `Tempo entre os dois cliques: <b>${numero(cal.duracaoSegundos).toFixed(3)} s</b><br>` + `Atraso do comando PARAR: ${numero(cal.atrasoFimMs).toFixed(0)} ms.`;
      }
      console.log("ESP confirmou encerramento da calibração.", {
        fimCliqueMs: fimRecebido,
        atrasoFimMs: cal.atrasoFimMs,
        pulsos: cal.pulsosTotais,
        duracao: cal.duracaoSegundos
      });
      comandoCalibracaoPendente = null;
      if (timeoutCalibracaoPendente) {
        clearTimeout(timeoutCalibracaoPendente);
        timeoutCalibracaoPendente = null;
      }
    }
  }, erro => {
    console.warn("Falha ao ler calibração:", erro.message);
  });
}
function desativarListenerCalibracao() {
  if (refCalibracaoRealtime) {
    refCalibracaoRealtime.off();
    refCalibracaoRealtime = null;
  }
  calibracaoGlobais = {};
}
function atualizarTelaPrincipal() {
  setTimeout(() => document.dispatchEvent(new Event("financeiro:atualizar")), 0);
  const listaPavilhoes = document.getElementById("lista-pavilhoes");
  const labelTotalGeral = document.getElementById("volume-total");
  if (!listaPavilhoes || !labelTotalGeral) {
    return;
  }
  listaPavilhoes.innerHTML = "";
  let somaVolumeGeral = 0;
  const resumo = {
    todos: 0,
    normal: 0,
    atencao: 0,
    critico: 0,
    offline: 0
  };
  const pavilhoesPreparados = [];
  for (const nomePavilhao in dadosGlobais) {
    const dados = dadosGlobais[nomePavilhao] || {};
    const vazao = numero(dados.vazaoAtual);
    const volume = numero(dados.total);
    somaVolumeGeral += volume;
    const status = calcularStatusPavilhao(nomePavilhao, dados);
    const infoVisual = obterInfoVisualPavilhao(nomePavilhao);
    resumo.todos++;
    if (resumo[status.tipo] !== undefined) {
      resumo[status.tipo]++;
    }
    pavilhoesPreparados.push({
      chave: nomePavilhao,
      dados: dados,
      vazao: vazao,
      volume: volume,
      status: status,
      infoVisual: infoVisual
    });
  }
  labelTotalGeral.innerText = `${formatarNumeroPainel(somaVolumeGeral)} L`;
  const atualizarTexto = (id, valor) => {
    const elemento = document.getElementById(id);
    if (elemento) {
      elemento.innerText = valor;
    }
  };
  atualizarTexto("resumo-total-pavs", resumo.todos);
  atualizarTexto("resumo-normal", resumo.normal);
  atualizarTexto("resumo-atencao", resumo.atencao);
  atualizarTexto("resumo-critico", resumo.critico);
  atualizarTexto("resumo-offline", resumo.offline);
  atualizarTexto("filtro-count-todos", resumo.todos);
  atualizarTexto("filtro-count-normal", resumo.normal);
  atualizarTexto("filtro-count-atencao", resumo.atencao);
  atualizarTexto("filtro-count-critico", resumo.critico);
  atualizarTexto("filtro-count-offline", resumo.offline);
  document.querySelectorAll(".filter-chip").forEach(botao => {
    botao.classList.toggle("active", botao.dataset.filtro === filtroPavilhoesAtual);
  });
  const termoBusca = normalizarBusca(termoBuscaPavilhao);
  const pavilhoesVisiveis = pavilhoesPreparados.filter(item => {
    const passaStatus = filtroPavilhoesAtual === "todos" || item.status.tipo === filtroPavilhoesAtual;
    if (!passaStatus) {
      return false;
    }
    if (!termoBusca) {
      return true;
    }
    const textoBusca = normalizarBusca([item.chave, item.infoVisual.nome, item.infoVisual.local].join(" "));
    return textoBusca.includes(termoBusca);
  });
  for (const item of pavilhoesVisiveis) {
    const {
      chave,
      vazao,
      volume,
      status,
      infoVisual
    } = item;
    const card = document.createElement("div");
    card.className = `pav-card pav-card--${status.tipo}`;
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("title", `Ver detalhes de ${infoVisual.nome}`);
    const nomeSeguro = escaparHTML(infoVisual.nome);
    const localSeguro = escaparHTML(infoVisual.local);
    const statusSeguro = escaparHTML(status.rotulo);
    let localHTML = "";
    if (infoVisual.local) {
      localHTML = `
                <span class="pav-card__local">
                    ${localSeguro}
                </span>
                `;
    }
    let conteudoPrincipal = "";
    if (status.tipo === "offline") {
      conteudoPrincipal = `
                <div class="offline-info">
                    <strong>
                        Sem comunicação
                    </strong>
 
                    <span>
                        Último contato há
                        ${formatarDuracao(status.idadeContato)}
                    </span>
                </div>
                `;
    } else {
      let blocoLimite = "";
      if (status.temLimite) {
        const percentualVisual = Math.max(0, Math.min(100, status.percentual));
        blocoLimite = `
                    <div class="limit-block">
                        <div class="limit-row">
                            <span>
                                Limite
                                ${escaparHTML(status.periodo.toLocaleLowerCase("pt-BR"))}
                            </span>
 
                            <strong>
                                ${formatarNumeroPainel(status.percentual, 1)}%
                            </strong>
                        </div>
 
                        <div class="progress-track">
                            <div
                                class="progress-fill"
                                style="width:${percentualVisual}%"
                            ></div>
                        </div>
 
                        <span class="limit-description">
                            ${status.tipo === "normal" ? "Consumo dentro do limite configurado" : status.tipo === "atencao" ? "Consumo próximo do limite configurado" : "Limite de consumo ultrapassado"}
                        </span>
                    </div>
                    `;
      } else {
        blocoLimite = `
                    <div class="limit-block">
                        <div class="no-limit">
                            Sem limite de consumo configurado
                        </div>
                    </div>
                    `;
      }
      conteudoPrincipal = `
                <div class="pav-card__metric">
                    <span>
                        Vazão atual
                    </span>
 
                    <strong>
                        ${formatarNumeroPainel(vazao)} L/min
                    </strong>
                </div>
 
                ${blocoLimite}
                `;
    }
    card.innerHTML = `
            <div class="pav-card__header">
                <div class="pav-card__name">
                    <h3>
                        ${nomeSeguro}
                    </h3>
 
                    ${localHTML}
                </div>
 
                <span
                    class="status-badge status-badge--${status.tipo}"
                >
                    <span
                        class="status-dot"
                        aria-hidden="true"
                    ></span>
 
                    ${statusSeguro}
                </span>
            </div>
 
            ${conteudoPrincipal}
 
            <div class="pav-card__footer">
                <span>
                    Volume total
                </span>
 
                <strong>
                    ${formatarNumeroPainel(volume)} L
                </strong>
            </div>
            `;
    card.onclick = () => {
      abrirDetalhes(chave);
    };
    card.addEventListener("keydown", evento => {
      if (evento.key === "Enter" || evento.key === " ") {
        evento.preventDefault();
        abrirDetalhes(chave);
      }
    });
    listaPavilhoes.appendChild(card);
  }
  const semResultados = document.getElementById("sem-resultados");
  if (semResultados) {
    semResultados.classList.toggle("hidden", pavilhoesVisiveis.length > 0);
  }
}
function configurarControlesPavilhoes() {
  const campoBusca = document.getElementById("busca-pavilhao");
  if (campoBusca && !campoBusca.dataset.configurado) {
    campoBusca.dataset.configurado = "1";
    campoBusca.addEventListener("input", evento => {
      termoBuscaPavilhao = evento.target.value.trim();
      atualizarTelaPrincipal();
    });
  }
  document.querySelectorAll(".filter-chip").forEach(botao => {
    if (botao.dataset.configurado) {
      return;
    }
    botao.dataset.configurado = "1";
    botao.addEventListener("click", () => {
      filtroPavilhoesAtual = botao.dataset.filtro || "todos";
      atualizarTelaPrincipal();
    });
  });
}
configurarControlesPavilhoes();
const cardGeral = document.getElementById("card-geral");
if (cardGeral) {
  cardGeral.onclick = () => abrirDetalhes("GERAL");
}
function abrirDetalhes(nome) {
  pavilhaoAberto = nome;
  preencherTelaDetalhes(nome);
  document.getElementById("tela-principal")?.classList.add("hidden");
  document.getElementById("tela-detalhes")?.classList.remove("hidden");
  atualizarVisibilidadeBotaoZerar();
  if (adminLogado && nome !== "GERAL") {
    carregarPontosCalibracao();
  }
}
const btnVoltar = document.getElementById("btn-voltar");
if (btnVoltar) {
  btnVoltar.onclick = () => {
    pavilhaoAberto = null;
    document.getElementById("tela-detalhes")?.classList.add("hidden");
    document.getElementById("tela-principal")?.classList.remove("hidden");
    atualizarVisibilidadeBotaoZerar();
  };
}
function somarObjetos(alvo, fonte) {
  if (!fonte) {
    return;
  }
  for (const chave in fonte) {
    alvo[chave] = numero(alvo[chave]) + numero(fonte[chave]);
  }
}
function calcularDadosGerais() {
  const agg = {
    vazaoAtual: 0,
    total: 0,
    horaAtual: 0,
    diaAtual: 0,
    semanaAtual: 0,
    mesAtual: 0,
    anoAtual: 0,
    historico24h: {},
    historico7dias: {},
    historico4semanas: {},
    historicoMes: {},
    historicoAno: {}
  };
  for (const pav in dadosGlobais) {
    const d = dadosGlobais[pav];
    if (!d) {
      continue;
    }
    agg.vazaoAtual += numero(d.vazaoAtual);
    agg.total += numero(d.total);
    agg.horaAtual += numero(d.horaAtual);
    agg.diaAtual += numero(d.diaAtual);
    agg.semanaAtual += numero(d.semanaAtual);
    agg.mesAtual += numero(d.mesAtual);
    agg.anoAtual += numero(d.anoAtual);
    somarObjetos(agg.historico24h, d.historico24h);
    somarObjetos(agg.historico7dias, d.historico7dias);
    somarObjetos(agg.historico4semanas, d.historico4semanas);
    somarObjetos(agg.historicoMes, d.historicoMes);
    somarObjetos(agg.historicoAno, d.historicoAno);
  }
  return agg;
}
function preencherTelaDetalhes(nome) {
  setTimeout(() => document.dispatchEvent(new Event("financeiro:atualizar")), 0);
  let dados;
  const detalheAtualizacao = document.getElementById("detalhe-atualizacao");
  const detalheLocal = document.getElementById("detalhe-local");
  const statusAlerta = document.getElementById("status-alerta-dia");
  if (nome === "GERAL") {
    dados = calcularDadosGerais();
    document.getElementById("detalhe-nome").innerText = "Visão Geral (Todos os Pavilhões)";
    if (detalheLocal) {
      detalheLocal.innerText = "Rede de monitoramento UFRB";
    }
    detalheAtualizacao.innerText = "Somatório em tempo real";
    statusAlerta.style.display = "none";
  } else {
    dados = dadosGlobais[nome];
    if (!dados) {
      return;
    }
    const infoVisual = obterInfoVisualPavilhao(nome);
    document.getElementById("detalhe-nome").innerText = infoVisual.nome;
    if (detalheLocal) {
      detalheLocal.innerText = infoVisual.local || "";
    }
    let textoData = "-";
    if (dados.ultimaAtualizacao) {
      textoData = `${dados.ultimaAtualizacao.data} às ${dados.ultimaAtualizacao.hora}`;
    }
    detalheAtualizacao.innerText = `Última atualização: ${textoData}`;
    statusAlerta.style.display = "block";
    const configPav = configuracoesGlobais[nome];
    if (!configPav || !configPav.limiteDia && !configPav.limiteSemana && !configPav.limiteMes) {
      statusAlerta.innerHTML = "⚪ Nenhum limite de alerta configurado para este pavilhão.";
      statusAlerta.style.color = "gray";
      document.getElementById("input-limite-dia").value = "";
      document.getElementById("input-limite-semana").value = "";
      document.getElementById("input-limite-mes").value = "";
    } else {
      document.getElementById("input-limite-dia").value = configPav.limiteDia || "";
      document.getElementById("input-limite-semana").value = configPav.limiteSemana || "";
      document.getElementById("input-limite-mes").value = configPav.limiteMes || "";
      const pctDia = configPav.limiteDia ? numero(dados.diaAtual) / numero(configPav.limiteDia) * 100 : 0;
      const pctSemana = configPav.limiteSemana ? numero(dados.semanaAtual) / numero(configPav.limiteSemana) * 100 : 0;
      const pctMes = configPav.limiteMes ? numero(dados.mesAtual) / numero(configPav.limiteMes) * 100 : 0;
      const maxPct = Math.max(pctDia, pctSemana, pctMes);
      let textoMaiorRisco = "Diário";
      if (maxPct === pctSemana && maxPct > pctDia) {
        textoMaiorRisco = "Semanal";
      } else if (maxPct === pctMes && maxPct > Math.max(pctDia, pctSemana)) {
        textoMaiorRisco = "Mensal";
      }
      if (maxPct < 80) {
        statusAlerta.innerHTML = `🟢 Consumo Normal (Maior risco é o ${textoMaiorRisco}: ${maxPct.toFixed(1)}%)`;
        statusAlerta.style.color = "green";
      } else if (maxPct < 100) {
        statusAlerta.innerHTML = `🟡 ATENÇÃO! Limite ${textoMaiorRisco} próximo (${maxPct.toFixed(1)}% atingido)`;
        statusAlerta.style.color = "#d35400";
      } else {
        statusAlerta.innerHTML = `🔴 LIMITE ${textoMaiorRisco.toUpperCase()} ULTRAPASSADO! (${maxPct.toFixed(1)}% atingido)`;
        statusAlerta.style.color = "red";
      }
    }
  }
  atualizarVisibilidadeBotaoZerar();
  document.getElementById("detalhe-vazao").innerText = `${numero(dados.vazaoAtual).toFixed(2)} L/min`;
  document.getElementById("detalhe-total").innerText = `${numero(dados.total).toFixed(2)} L`;
  document.getElementById("detalhe-hora").innerText = `${numero(dados.horaAtual).toFixed(2)} L`;
  document.getElementById("detalhe-dia").innerText = `${numero(dados.diaAtual).toFixed(2)} L`;
  document.getElementById("detalhe-semana").innerText = `${numero(dados.semanaAtual).toFixed(2)} L`;
  document.getElementById("detalhe-mes").innerText = `${numero(dados.mesAtual).toFixed(2)} L`;
  document.getElementById("detalhe-ano").innerText = `${numero(dados.anoAtual).toFixed(2)} L`;
  preencherLista(dados.historico24h, "lista-24h");
  preencherLista(dados.historico7dias, "lista-7d", true, ORDEM_DIAS);
  preencherLista(dados.historico4semanas, "lista-4s");
  document.getElementById("lista-mes-ano").innerHTML = "";
  preencherLista(dados.historicoMes, "lista-mes-ano", false, ORDEM_MESES);
  preencherLista(dados.historicoAno, "lista-mes-ano", false);
  const novaAssinaturaHoras = nome + "|" + JSON.stringify(dados.historico24h || {});
  if (novaAssinaturaHoras !== assinaturaGraficoHoras) {
    renderizarGrafico("graficoHoras", chartHoras, "Consumo Últimas 24h (L)", dados.historico24h, null, "#352575", c => chartHoras = c);
    assinaturaGraficoHoras = novaAssinaturaHoras;
  }
  const novaAssinaturaDias = nome + "|" + JSON.stringify(dados.historico7dias || {});
  if (novaAssinaturaDias !== assinaturaGraficoDias) {
    renderizarGrafico("graficoDias", chartDias, "Consumo Últimos 7 Dias (L)", dados.historico7dias, ORDEM_DIAS, "#526482", c => chartDias = c);
    assinaturaGraficoDias = novaAssinaturaDias;
  }
  const novaAssinaturaMeses = nome + "|" + JSON.stringify(dados.historicoMes || {});
  if (novaAssinaturaMeses !== assinaturaGraficoMeses) {
    renderizarGrafico("graficoMeses", chartMeses, "Consumo Mensal (L)", dados.historicoMes, ORDEM_MESES, "#9384b8", c => chartMeses = c);
    assinaturaGraficoMeses = novaAssinaturaMeses;
  }
  if (adminLogado && nome !== "GERAL") {
    preencherPainelTecnico(nome);
  }
}
function preencherPainelTecnico(nome) {
  const painel = document.getElementById("painel-tecnico-admin");
  if (!painel) {
    return;
  }
  if (!adminLogado || !nome || nome === "GERAL") {
    painel.style.display = "none";
    return;
  }
  painel.style.display = "block";
  const dados = dadosGlobais[nome] || {};
  const diag = dados.diagnostico || {};
  const ultimaAtualizacao = dados.ultimaAtualizacao || {};
  const tsContato = numero(ultimaAtualizacao.timestamp);
  const idadeContato = tsContato ? Date.now() / 1000 - tsContato : Infinity;
  const online = idadeContato < 180;
  document.getElementById("diag-status").innerText = online ? "🟢 Funcionando normalmente" : "🔴 Sem atualização recente";
  document.getElementById("diag-ultimo-contato").innerText = tsContato ? `${formatarTimestamp(tsContato)} (${formatarDuracao(idadeContato)} atrás)` : "-";
  document.getElementById("diag-uptime").innerText = formatarDuracao(diag.uptimeSegundos);
  document.getElementById("diag-rssi").innerText = formatarSinalWifi(diag.wifiRSSI);
  document.getElementById("diag-wifi-quedas").innerText = diag.contadorQuedasWifi ?? "-";
  const motivoReset = diag.motivoUltimoReset || "DESCONHECIDO";
  document.getElementById("diag-reset").innerText = traduzirMotivoReset(motivoReset);
  document.getElementById("diag-reset-explicacao").innerText = explicarMotivoReset(motivoReset);
  const gap = diag.ultimoGap || {};
  const gapSegundos = numero(gap.segundos);
  const gapVolume = numero(gap.volumeMedido);
  const avisoSemGap = document.getElementById("diag-gap-sem-registro");
  const detalhesGap = document.getElementById("diag-gap-detalhes");
  if (gapSegundos <= 0 || !numero(gap.inicioTimestamp) || !numero(gap.fimTimestamp)) {
    if (avisoSemGap) {
      avisoSemGap.style.display = "block";
    }
    if (detalhesGap) {
      detalhesGap.style.display = "none";
    }
  } else {
    if (avisoSemGap) {
      avisoSemGap.style.display = "none";
    }
    if (detalhesGap) {
      detalhesGap.style.display = "block";
    }
    document.getElementById("diag-gap-inicio").innerText = formatarTimestamp(gap.inicioTimestamp);
    document.getElementById("diag-gap-fim").innerText = formatarTimestamp(gap.fimTimestamp);
    document.getElementById("diag-gap-duracao").innerText = formatarDuracao(gapSegundos);
    document.getElementById("diag-gap-causa").innerText = gap.causaProvavel || "Não identificado";
    if (gap.medicaoConfiavel === false) {
      document.getElementById("diag-gap-volume").innerText = `${gapVolume.toFixed(2)} L registrados, mas houve reinicialização no período`;
    } else {
      document.getElementById("diag-gap-volume").innerText = `${gapVolume.toFixed(2)} L`;
    }
  }
  const cal = calibracaoGlobais[nome] || {};
  const elementoEstadoCal = document.getElementById("cal-estado");
  const elementoTempoCal = document.getElementById("cal-tempo");
  if (comandoCalibracaoPendente && comandoCalibracaoPendente.pavilhao === nome) {
    if (comandoCalibracaoPendente.tipo === "iniciar") {
      if (elementoEstadoCal) {
        elementoEstadoCal.innerText = "🟡 INICIANDO...";
      }
    } else if (comandoCalibracaoPendente.tipo === "parar") {
      if (elementoEstadoCal) {
        elementoEstadoCal.innerText = "🟡 ENCERRANDO...";
      }
    }
  } else if (elementoEstadoCal) {
    elementoEstadoCal.innerText = cal.ativa ? "🟢 EM CALIBRAÇÃO" : "⚪ Parado";
  }
  if (calibracaoVisualPavilhao === nome && calibracaoVisualInicioMs > 0) {
    atualizarCronometroCalibracaoVisual();
  } else if (elementoTempoCal) {
    elementoTempoCal.innerText = formatarDuracao(cal.duracaoSegundos);
  }
  document.getElementById("cal-pulsos").innerText = Math.round(numero(cal.pulsosTotais));
  document.getElementById("cal-pulsos-atual").innerText = Math.round(numero(cal.pulsosUltimoIntervalo));
  document.getElementById("cal-intervalo-ms").innerText = `${numero(cal.intervaloUltimaLeituraMs).toFixed(0)} ms`;
  document.getElementById("cal-freq-atual").innerText = `${numero(cal.frequenciaContagemHz).toFixed(3)} Hz`;
  document.getElementById("cal-freq-media10").innerText = `${numero(cal.frequenciaMedia10sHz).toFixed(3)} Hz`;
  document.getElementById("cal-freq-media").innerText = `${numero(cal.frequenciaMediaEnsaioHz).toFixed(3)} Hz`;
  document.getElementById("cal-freq-min").innerText = `${numero(cal.frequenciaMinComPulsoHz).toFixed(3)} Hz`;
  document.getElementById("cal-freq-max").innerText = `${numero(cal.frequenciaMaxHz).toFixed(3)} Hz`;
  if (document.getElementById("cal-periodo-mediano")) {
    document.getElementById("cal-periodo-mediano").innerText = `${numero(cal.periodoMedianoMs).toFixed(2)} ms`;
  }
  if (document.getElementById("cal-freq-periodo")) {
    document.getElementById("cal-freq-periodo").innerText = `${numero(cal.frequenciaPeriodoHz).toFixed(3)} Hz`;
  }
  if (document.getElementById("cal-metodo")) {
    document.getElementById("cal-metodo").innerText = cal.metodoUsado || "-";
  }
  if (document.getElementById("cal-freq-usada")) {
    document.getElementById("cal-freq-usada").innerText = `${numero(cal.frequenciaUsadaHz).toFixed(3)} Hz`;
  }
  if (document.getElementById("cal-sem-pulso")) {
    document.getElementById("cal-sem-pulso").innerText = Math.round(numero(cal.intervalosSemPulso));
  }
  if (document.getElementById("cal-percent-sem-pulso")) {
    document.getElementById("cal-percent-sem-pulso").innerText = `${numero(cal.percentualTempoSemPulso).toFixed(2)} %`;
  }
  document.getElementById("cal-vazao-atual").innerText = `${numero(cal.vazaoEstimadaAtual).toFixed(3)} L/min`;
  document.getElementById("cal-vazao-media").innerText = `${numero(cal.vazaoEstimadaPeriodo).toFixed(3)} L/min`;
  const btnIniciarCal = document.getElementById("btn-iniciar-calibracao");
  const btnPararCal = document.getElementById("btn-parar-calibracao");
  if (btnIniciarCal) {
    btnIniciarCal.disabled = false;
  }
  if (btnPararCal) {
    btnPararCal.disabled = false;
  }
}
function exigirAdminEPavilhao() {
  if (!adminLogado) {
    alert("Apenas administradores podem usar esta função.");
    return false;
  }
  if (!pavilhaoAberto || pavilhaoAberto === "GERAL") {
    alert("Abra um pavilhão específico.");
    return false;
  }
  return true;
}
function reiniciarEspRemotamente() {
  if (!exigirAdminEPavilhao()) {
    return;
  }
  if (!confirm(`Reiniciar o ESP32 de ${pavilhaoAberto}? Os acumulados salvos em memória não serão zerados.`)) {
    return;
  }
  db.ref(`comandos/${pavilhaoAberto}/reiniciar`).set(true).then(() => alert("✅ Comando enviado. Se o ESP estiver conectado ao Firebase, deverá reiniciar em alguns segundos.")).catch(erro => alert("❌ Erro: " + erro.message));
}
function iniciarCalibracaoRemota() {
  if (!exigirAdminEPavilhao()) {
    return;
  }
  if (!confirm("Iniciar um novo ensaio de calibração?\n\n" + "A contagem oficial será corrigida para começar exatamente " + "no instante deste clique. O volume normal do sistema NÃO será zerado.")) {
    return;
  }
  const pav = pavilhaoAberto;
  const instanteClique = horarioCliqueFirebaseMs();
  const r = document.getElementById("cal-resultado");
  iniciarCronometroCalibracaoVisual(pav, instanteClique);
  const estado = document.getElementById("cal-estado");
  if (estado) {
    estado.innerText = "🟡 INICIANDO...";
  }
  if (r) {
    r.innerHTML = "<b>⏳ Clique registrado.</b><br>" + "O cronômetro visual já começou. Enviando ao ESP32...";
  }
  comandoCalibracaoPendente = {
    tipo: "iniciar",
    pavilhao: pav,
    instanteCliqueMs: instanteClique
  };
  if (timeoutCalibracaoPendente) {
    clearTimeout(timeoutCalibracaoPendente);
  }
  db.ref(`comandos/${pav}/calibracao`).update({
    iniciar: true,
    parar: false,
    inicioCliqueMs: instanteClique,
    fimCliqueMs: 0
  }).then(() => {
    if (r) {
      r.innerHTML = "<b>⏳ Comando gravado no Firebase.</b><br>" + "Aguardando o ESP32 confirmar o mesmo instante de início...";
    }
    timeoutCalibracaoPendente = setTimeout(() => {
      if (comandoCalibracaoPendente && comandoCalibracaoPendente.tipo === "iniciar" && comandoCalibracaoPendente.pavilhao === pav) {
        if (r) {
          r.innerHTML = "<b style='color:#d35400;'>⚠️ O ESP32 não confirmou o início em até 20 s.</b><br>" + "Descarte este ensaio.";
        }
        comandoCalibracaoPendente = null;
      }
    }, 20000);
  }).catch(erro => {
    comandoCalibracaoPendente = null;
    if (r) {
      r.innerHTML = "<b style='color:red;'>❌ Falha ao enviar comando.</b>";
    }
    alert("❌ Erro: " + erro.message);
  });
}
function pararCalibracaoRemota() {
  if (!exigirAdminEPavilhao()) {
    return;
  }
  const pav = pavilhaoAberto;
  const instanteClique = horarioCliqueFirebaseMs();
  const r = document.getElementById("cal-resultado");
  pararCronometroCalibracaoVisual(pav, instanteClique);
  const estado = document.getElementById("cal-estado");
  if (estado) {
    estado.innerText = "🟡 ENCERRANDO...";
  }
  if (r) {
    r.innerHTML = "<b>⏳ Clique de encerramento registrado.</b><br>" + "O cronômetro visual já parou. Enviando ao ESP32...";
  }
  comandoCalibracaoPendente = {
    tipo: "parar",
    pavilhao: pav,
    instanteCliqueMs: instanteClique
  };
  if (timeoutCalibracaoPendente) {
    clearTimeout(timeoutCalibracaoPendente);
  }
  db.ref(`comandos/${pav}/calibracao`).update({
    iniciar: false,
    parar: true,
    fimCliqueMs: instanteClique
  }).then(() => {
    if (r) {
      r.innerHTML = "<b>⏳ Comando de encerramento gravado no Firebase.</b><br>" + "Aguardando o ESP32 calcular os pulsos exatos entre os dois cliques...";
    }
    timeoutCalibracaoPendente = setTimeout(() => {
      if (comandoCalibracaoPendente && comandoCalibracaoPendente.tipo === "parar" && comandoCalibracaoPendente.pavilhao === pav) {
        if (r) {
          r.innerHTML = "<b style='color:#d35400;'>⚠️ O ESP32 não confirmou o encerramento em até 20 s.</b><br>" + "Descarte este ensaio.";
        }
        comandoCalibracaoPendente = null;
      }
    }, 20000);
  }).catch(erro => {
    comandoCalibracaoPendente = null;
    if (r) {
      r.innerHTML = "<b style='color:red;'>❌ Falha ao enviar comando de encerramento.</b>";
    }
    alert("❌ Erro: " + erro.message);
  });
}
function salvarPontoCalibracao() {
  if (!exigirAdminEPavilhao()) {
    return;
  }
  const cal = calibracaoGlobais[pavilhaoAberto];
  if (!cal) {
    return alert("Ainda não há dados de calibração recebidos do ESP32.");
  }
  if (cal.ativa) {
    return alert("Encerre o ensaio antes de salvar o ponto.");
  }

  // A janela de pulsos precisa cobrir o ensaio para o ponto ser salvo.
  if (cal.valida === false) {
    return alert("Este ensaio foi marcado como inválido pelo ESP32.\n\n" + (cal.erro || "Repita o ensaio."));
  }
  const volumeReal = parseFloat(document.getElementById("input-volume-real-cal").value);
  const pulsos = numero(cal.pulsosTotais);
  const duracao = numero(cal.duracaoSegundos);
  if (!(volumeReal > 0)) {
    return alert("Informe o volume real observado no hidrômetro em litros.");
  }
  if (!(pulsos > 0) || !(duracao > 0)) {
    return alert("Ensaio sem pulsos ou sem duração válida.");
  }
  const pulsosPorLitro = pulsos / volumeReal;
  const fatorK = pulsosPorLitro / 60.0;
  const vazaoRealMedia = 60.0 * volumeReal / duracao;
  const frequenciaMedia = pulsos / duracao;
  const ponto = {
    criadoEm: firebase.database.ServerValue.TIMESTAMP,
    duracaoSegundos: duracao,
    volumeRealLitros: volumeReal,
    pulsosTotais: pulsos,
    pulsosPorLitro: pulsosPorLitro,
    fatorK_Hz_por_Lmin: fatorK,
    frequenciaMediaHz: frequenciaMedia,
    frequenciaMinComPulsoHz: numero(cal.frequenciaMinComPulsoHz),
    frequenciaMaxHz: numero(cal.frequenciaMaxHz),
    vazaoRealMediaLmin: vazaoRealMedia,
    percentualTempoSemPulso: numero(cal.percentualTempoSemPulso),
    periodoMedianoMs: numero(cal.periodoMedianoMs),
    frequenciaPeriodoHz: numero(cal.frequenciaPeriodoHz),
    fatorUsadoDuranteEnsaio: numero(cal.fatorAtual),
    atrasoInicioMs: numero(cal.atrasoInicioMs),
    atrasoFimMs: numero(cal.atrasoFimMs),
    inicioCliqueMs: numero(cal.inicioCliqueMs),
    fimCliqueMs: numero(cal.fimCliqueMs),
    ensaioValido: cal.valida !== false
  };
  db.ref(`calibracoes/${pavilhaoAberto}`).push(ponto).then(() => {
    document.getElementById("cal-resultado").innerHTML = `
 
                    <b>✅ Ponto salvo</b>
                    <br><br>
 
                    Vazão real média:
                    <b>
                        ${vazaoRealMedia.toFixed(4)} L/min
                    </b>
                    <br>
 
                    Frequência média:
                    <b>
                        ${frequenciaMedia.toFixed(4)} Hz
                    </b>
                    <br>
 
                    Pulsos/L:
                    <b>
                        ${pulsosPorLitro.toFixed(2)}
                    </b>
                    <br>
 
                    K para Q=f/K:
                    <b>
                        ${fatorK.toFixed(4)}
                    </b>
                `;
    carregarPontosCalibracao();
  }).catch(erro => alert("❌ Erro ao salvar ponto: " + erro.message));
}
function excluirPontoCalibracao(idPonto) {
  if (!exigirAdminEPavilhao()) {
    return;
  }
  if (!idPonto) {
    return;
  }
  if (!confirm("Excluir este ponto de calibração?\n\nEssa ação remove somente este ensaio salvo. Os demais pontos e os dados normais de consumo não serão alterados.")) {
    return;
  }
  db.ref(`calibracoes/${pavilhaoAberto}/${idPonto}`).remove().then(() => {
    carregarPontosCalibracao();
    const r = document.getElementById("cal-resultado");
    if (r) {
      r.innerHTML = "<b>🗑️ Ponto de calibração excluído.</b>";
    }
  }).catch(erro => alert("❌ Erro ao excluir ponto: " + erro.message));
}
function carregarPontosCalibracao() {
  if (!adminLogado || !pavilhaoAberto || pavilhaoAberto === "GERAL") {
    return;
  }
  const caixa = document.getElementById("lista-pontos-cal");
  if (!caixa) {
    return;
  }
  caixa.innerHTML = "Carregando...";
  db.ref(`calibracoes/${pavilhaoAberto}`).limitToLast(30).once("value").then(snapshot => {
    const pontos = [];
    snapshot.forEach(child => {
      pontos.push({
        id: child.key,
        ...child.val()
      });
    });
    pontos.sort((a, b) => numero(a.frequenciaMediaHz) - numero(b.frequenciaMediaHz));
    if (!pontos.length) {
      caixa.innerHTML = "Nenhum ponto salvo.";
      return;
    }
    let html = "<table>" + "<tr>" + "<th>Q real</th>" + "<th>f média</th>" + "<th>P/L</th>" + "<th>K</th>" + "<th>Sem pulso</th>" + "<th>Ação</th>" + "</tr>";
    for (const p of pontos) {
      html += `
                        <tr>
 
                            <td>
                                ${numero(p.vazaoRealMediaLmin).toFixed(3)}
                            </td>
 
                            <td>
                                ${numero(p.frequenciaMediaHz).toFixed(3)} Hz
                            </td>
 
                            <td>
                                ${numero(p.pulsosPorLitro).toFixed(1)}
                            </td>
 
                            <td>
                                ${numero(p.fatorK_Hz_por_Lmin).toFixed(4)}
                            </td>
 
                            <td>
                                ${numero(p.percentualTempoSemPulso).toFixed(1)} %
                            </td>
 
                            <td>
 
                                <button
                                    type="button"
                                    onclick="excluirPontoCalibracao('${p.id}')"
 
                                    style="
                                        border:0;
                                        border-radius:5px;
                                        padding:5px 8px;
                                        background:#dc3545;
                                        color:white;
                                        font-weight:bold;
                                        cursor:pointer;
                                    "
 
                                    title="Excluir este ensaio"
                                >
                                    🗑️ Excluir
                                </button>
 
                            </td>
 
                        </tr>
                    `;
    }
    html += "</table>";
    caixa.innerHTML = html;
  }).catch(erro => {
    caixa.innerText = "Erro ao carregar pontos: " + erro.message;
  });
}
function salvarLimitesPavilhao() {
  if (!adminLogado) {
    return alert("Apenas administradores podem alterar limites.");
  }
  if (!pavilhaoAberto || pavilhaoAberto === "GERAL") {
    return;
  }
  const strDia = document.getElementById("input-limite-dia").value;
  const strSemana = document.getElementById("input-limite-semana").value;
  const strMes = document.getElementById("input-limite-mes").value;
  const dados = {
    limiteDia: strDia === "" ? null : Number(strDia),
    limiteSemana: strSemana === "" ? null : Number(strSemana),
    limiteMes: strMes === "" ? null : Number(strMes)
  };
  db.ref(`configuracoes/${pavilhaoAberto}`).update(dados).then(() => alert("✅ Limites salvos com sucesso!")).catch(erro => alert("❌ Erro: " + erro.message));
}
function preencherLista(objHistorico, idElemento, limpar = true, ordemReferencia = null) {
  const ul = document.getElementById(idElemento);
  if (!ul) {
    return;
  }
  if (limpar) {
    ul.innerHTML = "";
  }
  if (!objHistorico) {
    return;
  }
  let chaves = Object.keys(objHistorico);
  if (ordemReferencia) {
    chaves = chaves.sort((a, b) => ordemReferencia.indexOf(a) - ordemReferencia.indexOf(b));
  }
  for (const chave of chaves) {
    const li = document.createElement("li");
    li.innerHTML = `<span>${chave}</span> <b>${numero(objHistorico[chave]).toFixed(2)} L</b>`;
    ul.appendChild(li);
  }
}
function renderizarGrafico(idCanvas, varChart, titulo, objDados, ordemRef, cor, saveChartRef) {
  if (!objDados) {
    return;
  }
  let chaves = Object.keys(objDados);
  if (ordemRef) {
    chaves = chaves.sort((a, b) => ordemRef.indexOf(a) - ordemRef.indexOf(b));
  }
  const valores = chaves.map(c => Number(numero(objDados[c]).toFixed(2)));
  const canvas = document.getElementById(idCanvas);
  if (!canvas) {
    return;
  }
  const ctx = canvas.getContext("2d");
  if (varChart) {
    varChart.destroy();
  }
  const novoGrafico = new Chart(ctx, {
    type: "bar",
    data: {
      labels: chaves,
      datasets: [{
        label: titulo,
        data: valores,
        backgroundColor: cor,
        borderRadius: 4
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: {
          display: true
        }
      },
      scales: {
        y: {
          beginAtZero: true
        }
      }
    }
  });
  saveChartRef(novoGrafico);
}
const btnZerar = document.getElementById("btn-zerar");
if (btnZerar) {
  btnZerar.onclick = () => {
    if (!adminLogado) {
      return alert("Apenas administradores podem zerar dados.");
    }
    if (!pavilhaoAberto || pavilhaoAberto === "GERAL") {
      return;
    }
    if (!confirm("Tem certeza que deseja zerar TODOS os dados de " + pavilhaoAberto + "?")) {
      return;
    }
    db.ref(`comandos/${pavilhaoAberto}/zerar`).set(true).then(() => alert("✅ Comando enviado! O ESP32 irá zerar a memória no próximo ciclo.")).catch(erro => alert("❌ ERRO ao enviar comando: " + erro.message));
  };
}
if (document.getElementById("btn-reiniciar-esp")) {
  document.getElementById("btn-reiniciar-esp").onclick = reiniciarEspRemotamente;
}
if (document.getElementById("btn-iniciar-calibracao")) {
  document.getElementById("btn-iniciar-calibracao").onclick = iniciarCalibracaoRemota;
}
if (document.getElementById("btn-parar-calibracao")) {
  document.getElementById("btn-parar-calibracao").onclick = pararCalibracaoRemota;
}
if (document.getElementById("btn-salvar-ponto-cal")) {
  document.getElementById("btn-salvar-ponto-cal").onclick = salvarPontoCalibracao;
}
setInterval(() => {
  if (adminLogado && pavilhaoAberto && pavilhaoAberto !== "GERAL") {
    preencherPainelTecnico(pavilhaoAberto);
  }
}, 10000);
const modal = document.getElementById("modal-exportacao");
const selectPavExport = document.getElementById("exp-nome-pav");
function garantirOpcaoGeralExportacao() {
  const existente = document.querySelector('input[name="exp-escopo"][value="geral"]');
  if (existente) {
    return;
  }
  const radioSelecionado = document.querySelector('input[name="exp-escopo"][value="selecionado"]');
  if (!radioSelecionado) {
    return;
  }
  const labelSelecionado = radioSelecionado.closest("label");
  const grupo = radioSelecionado.closest(".export-group");
  if (!labelSelecionado || !grupo) {
    return;
  }
  const labelGeral = document.createElement("label");
  labelGeral.innerHTML = '<input type="radio" name="exp-escopo" value="geral"> Visão Geral (somatório de todos os pavilhões)';
  const quebra = document.createElement("br");
  grupo.insertBefore(labelGeral, labelSelecionado);
  grupo.insertBefore(quebra, labelSelecionado);
}
garantirOpcaoGeralExportacao();
function atualizarEstadoSelectExportacao() {
  if (!selectPavExport) {
    return;
  }
  const escopo = document.querySelector('input[name="exp-escopo"]:checked')?.value;
  selectPavExport.disabled = escopo !== "selecionado";
}
document.querySelectorAll('input[name="exp-escopo"]').forEach(radio => {
  radio.addEventListener("change", atualizarEstadoSelectExportacao);
});
function carregarSelectPavilhoes() {
  if (!selectPavExport) {
    return;
  }
  selectPavExport.innerHTML = "";
  for (const pav in dadosGlobais) {
    const opt = document.createElement("option");
    opt.value = pav;
    const infoVisual = obterInfoVisualPavilhao(pav);
    opt.innerText = infoVisual.local ? `${infoVisual.nome} — ${infoVisual.local}` : infoVisual.nome;
    selectPavExport.appendChild(opt);
  }
}
function arredondar2(valor) {
  const n = numero(valor);
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
function aplicarFormatoDuasCasas(ws) {
  for (const endereco in ws) {
    if (endereco.startsWith("!")) {
      continue;
    }
    const celula = ws[endereco];
    if (celula && celula.t === "n") {
      celula.v = arredondar2(celula.v);
      celula.z = "0.00";
      delete celula.w;
    }
  }
  return ws;
}
function limparNomeArquivo(texto) {
  const nome = String(texto || "Relatorio").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return nome || "Relatorio";
}
function nomeArquivoPavilhao(pav) {
  const info = obterInfoVisualPavilhao(pav);
  const base = info.local ? `${info.nome}_${info.local}` : info.nome;
  return limparNomeArquivo(base);
}
function baixarBlob(conteudo, tipo, nomeArquivo) {
  const blob = new Blob([conteudo], {
    type: tipo
  });
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = nomeArquivo;
  link.style.visibility = "hidden";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
function escaparCampoCSV(valor) {
  let texto = valor === null || valor === undefined ? "" : String(valor);
  if (/[;"\r\n]/.test(texto)) {
    texto = `"${texto.replace(/"/g, '""')}"`;
  }
  return texto;
}
function valorParaCSV(valor) {
  if (typeof valor === "number" && Number.isFinite(valor)) {
    return escaparCampoCSV(valor.toFixed(2).replace(".", ","));
  }
  return escaparCampoCSV(valor);
}
function matrizParaCSV(matriz) {
  return matriz.map(linha => linha.map(valorParaCSV).join(";")).join("\r\n");
}
function ordenarPeriodos24h(chaves) {
  return [...chaves].sort((a, b) => {
    const horaA = parseInt(String(a).slice(0, 2), 10);
    const horaB = parseInt(String(b).slice(0, 2), 10);
    return numero(horaA) - numero(horaB);
  });
}
function ordenarChavesHistorico(hist, tipo) {
  let chaves = Object.keys(hist || {});
  if (tipo === "24h") {
    return ordenarPeriodos24h(chaves);
  }
  if (tipo === "7d") {
    return chaves.sort((a, b) => ORDEM_DIAS.indexOf(a) - ORDEM_DIAS.indexOf(b));
  }
  if (tipo === "mes") {
    return chaves.sort((a, b) => ORDEM_MESES.indexOf(a) - ORDEM_MESES.indexOf(b));
  }
  return chaves;
}
function somarHistorico(hist) {
  return arredondar2(Object.values(hist || {}).reduce((soma, valor) => soma + numero(valor), 0));
}
function obterMetadadosRelatorio(pav, geral = false) {
  if (geral) {
    return {
      nome: "Visão Geral — Todos os Pavilhões",
      local: "Rede de monitoramento UFRB"
    };
  }
  return obterInfoVisualPavilhao(pav);
}
function criarMatrizCabecalho(tituloRelatorio, pav, geral = false) {
  const info = obterMetadadosRelatorio(pav, geral);
  const matriz = [["RELATÓRIO DE CONSUMO DE ÁGUA"], [geral ? "Escopo" : "Pavilhão", info.nome], [geral ? "Abrangência" : "Local", info.local || "-"], ["Relatório", tituloRelatorio], ["Gerado em", new Date().toLocaleString("pt-BR")], []];
  return matriz;
}
function configurarAparenciaPlanilha(ws, quantidadeColunas, linhaCabecalhoTabela, ultimaLinhaTabela) {
  ws["!merges"] = [{
    s: {
      r: 0,
      c: 0
    },
    e: {
      r: 0,
      c: Math.max(0, quantidadeColunas - 1)
    }
  }];
  if (quantidadeColunas === 2) {
    ws["!cols"] = [{
      wch: 26
    }, {
      wch: 20
    }];
  } else {
    ws["!cols"] = [{
      wch: 30
    }, {
      wch: 22
    }, {
      wch: 20
    }];
  }
  ws["!rows"] = [{
    hpt: 24
  }];
  if (linhaCabecalhoTabela && ultimaLinhaTabela && ultimaLinhaTabela >= linhaCabecalhoTabela) {
    const ultimaColuna = XLSX.utils.encode_col(quantidadeColunas - 1);
    ws["!autofilter"] = {
      ref: `A${linhaCabecalhoTabela}:${ultimaColuna}${ultimaLinhaTabela}`
    };
  }
  aplicarFormatoDuasCasas(ws);
  return ws;
}
function criarPlanilhaResumo(dados, pav, geral = false) {
  const matriz = criarMatrizCabecalho("Dados atuais", pav, geral);
  matriz.push(["Indicador", "Valor"]);
  matriz.push(["Vazão Atual (L/min)", arredondar2(dados.vazaoAtual)]);
  matriz.push(["Volume Total (L)", arredondar2(dados.total)]);
  matriz.push(["Última Atualização", geral ? "Dados agregados dos pavilhões" : dados.ultimaAtualizacao ? `${dados.ultimaAtualizacao.data} ${dados.ultimaAtualizacao.hora}` : "Sem dados"]);
  const ws = XLSX.utils.aoa_to_sheet(matriz);
  return configurarAparenciaPlanilha(ws, 2, 7, matriz.length);
}
function criarPlanilhaHistorico(dados, pav, geral, configuracao) {
  const hist = dados[configuracao.chave] || {};
  const chaves = ordenarChavesHistorico(hist, configuracao.tipo);
  if (!chaves.length) {
    return null;
  }
  const matriz = criarMatrizCabecalho(configuracao.titulo, pav, geral);
  matriz.push([configuracao.nomePeriodo, "Consumo (L)"]);
  for (const periodo of chaves) {
    matriz.push([periodo, arredondar2(hist[periodo])]);
  }
  matriz.push([configuracao.rotuloTotal, somarHistorico(hist)]);
  const ws = XLSX.utils.aoa_to_sheet(matriz);
  return configurarAparenciaPlanilha(ws, 2, 7, matriz.length);
}
const CONFIGURACOES_HISTORICOS_EXPORTACAO = [{
  checkbox: "exp-24h",
  aba: "24 Horas",
  titulo: "Consumo horário — últimas 24 horas",
  chave: "historico24h",
  tipo: "24h",
  nomePeriodo: "Período",
  rotuloTotal: "TOTAL 24H"
}, {
  checkbox: "exp-7d",
  aba: "7 Dias",
  titulo: "Consumo diário — últimos 7 dias",
  chave: "historico7dias",
  tipo: "7d",
  nomePeriodo: "Dia",
  rotuloTotal: "TOTAL 7 DIAS"
}, {
  checkbox: "exp-mes",
  aba: "Mensal",
  titulo: "Consumo mensal",
  chave: "historicoMes",
  tipo: "mes",
  nomePeriodo: "Mês",
  rotuloTotal: "TOTAL DOS MESES EXIBIDOS"
}];
function criarWorkbookRelatorio(dados, pav, geral = false) {
  const wb = XLSX.utils.book_new();
  if (document.getElementById("exp-atual")?.checked) {
    XLSX.utils.book_append_sheet(wb, criarPlanilhaResumo(dados, pav, geral), "Resumo");
  }
  for (const configuracao of CONFIGURACOES_HISTORICOS_EXPORTACAO) {
    if (!document.getElementById(configuracao.checkbox)?.checked) {
      continue;
    }
    const ws = criarPlanilhaHistorico(dados, pav, geral, configuracao);
    if (!ws) {
      continue;
    }
    XLSX.utils.book_append_sheet(wb, ws, configuracao.aba);
  }
  return wb;
}
function criarSecaoCSVResumo(dados, pav, geral = false) {
  const matriz = criarMatrizCabecalho("Dados atuais", pav, geral);
  matriz.push(["Indicador", "Valor"], ["Vazão Atual (L/min)", arredondar2(dados.vazaoAtual)], ["Volume Total (L)", arredondar2(dados.total)], ["Última Atualização", geral ? "Dados agregados dos pavilhões" : dados.ultimaAtualizacao ? `${dados.ultimaAtualizacao.data} ${dados.ultimaAtualizacao.hora}` : "Sem dados"]);
  return matrizParaCSV(matriz);
}
function criarSecaoCSVHistorico(dados, pav, geral, configuracao) {
  const hist = dados[configuracao.chave] || {};
  const chaves = ordenarChavesHistorico(hist, configuracao.tipo);
  if (!chaves.length) {
    return "";
  }
  const matriz = criarMatrizCabecalho(configuracao.titulo, pav, geral);
  matriz.push([configuracao.nomePeriodo, "Consumo (L)"]);
  for (const periodo of chaves) {
    matriz.push([periodo, arredondar2(hist[periodo])]);
  }
  matriz.push([configuracao.rotuloTotal, somarHistorico(hist)]);
  return matrizParaCSV(matriz);
}
function criarCSVRelatorio(dados, pav, geral = false) {
  const secoes = [];
  if (document.getElementById("exp-atual")?.checked) {
    secoes.push(criarSecaoCSVResumo(dados, pav, geral));
  }
  for (const configuracao of CONFIGURACOES_HISTORICOS_EXPORTACAO) {
    if (!document.getElementById(configuracao.checkbox)?.checked) {
      continue;
    }
    const secao = criarSecaoCSVHistorico(dados, pav, geral, configuracao);
    if (secao) {
      secoes.push(secao);
    }
  }
  return "\uFEFF" + secoes.join("\r\n\r\n\r\n");
}
function calcularDadosGeraisExportacao() {
  return calcularDadosGerais();
}
function existemTiposSelecionadosExportacao() {
  return ["exp-atual", "exp-24h", "exp-7d", "exp-mes"].some(id => document.getElementById(id)?.checked);
}
if (document.getElementById("btn-abrir-exportacao")) {
  document.getElementById("btn-abrir-exportacao").onclick = () => {
    garantirOpcaoGeralExportacao();
    carregarSelectPavilhoes();
    modal.style.display = "block";
    const r = document.querySelector('input[name="exp-escopo"][value="todos"]');
    if (r) {
      r.checked = true;
    }
    atualizarEstadoSelectExportacao();
  };
}
if (document.getElementById("btn-exportar-pav")) {
  document.getElementById("btn-exportar-pav").onclick = () => {
    garantirOpcaoGeralExportacao();
    carregarSelectPavilhoes();
    modal.style.display = "block";
    if (pavilhaoAberto === "GERAL") {
      const r = document.querySelector('input[name="exp-escopo"][value="geral"]');
      if (r) {
        r.checked = true;
      }
    } else {
      const r = document.querySelector('input[name="exp-escopo"][value="selecionado"]');
      if (r) {
        r.checked = true;
      }
      if (selectPavExport) {
        selectPavExport.value = pavilhaoAberto;
      }
    }
    atualizarEstadoSelectExportacao();
  };
}
if (document.getElementById("btn-fechar-modal")) {
  document.getElementById("btn-fechar-modal").onclick = () => {
    modal.style.display = "none";
  };
}
if (document.getElementById("btn-gerar-relatorio")) {
  document.getElementById("btn-gerar-relatorio").onclick = () => {
    const escopoSelecionado = document.querySelector('input[name="exp-escopo"]:checked');
    const formatoSelecionado = document.querySelector('input[name="exp-formato"]:checked');
    if (!escopoSelecionado || !formatoSelecionado) {
      return alert("Selecione o escopo e o formato do relatório.");
    }
    if (!existemTiposSelecionadosExportacao()) {
      return alert("Selecione pelo menos um tipo de dado para exportar.");
    }
    const escopo = escopoSelecionado.value;
    const formato = formatoSelecionado.value;
    const pavEspecifico = selectPavExport ? selectPavExport.value : "";
    if (escopo === "geral") {
      const dadosGerais = calcularDadosGeraisExportacao();
      if (formato === "xlsx") {
        const wb = criarWorkbookRelatorio(dadosGerais, "GERAL", true);
        if (!wb.SheetNames.length) {
          return alert("Não existem dados disponíveis para os relatórios selecionados.");
        }
        XLSX.writeFile(wb, "Relatorio_Geral_UFRB.xlsx");
      } else {
        const csv = criarCSVRelatorio(dadosGerais, "GERAL", true);
        baixarBlob(csv, "text/csv;charset=utf-8;", "Relatorio_Geral_UFRB.csv");
      }
      modal.style.display = "none";
      return;
    }
    let listaPavilhoes = [];
    if (escopo === "todos") {
      listaPavilhoes = Object.keys(dadosGlobais);
    } else {
      if (!dadosGlobais[pavEspecifico]) {
        return alert("Selecione um pavilhão válido!");
      }
      listaPavilhoes = [pavEspecifico];
    }
    if (!listaPavilhoes.length) {
      return alert("Nenhum pavilhão disponível para exportação.");
    }
    listaPavilhoes.forEach((pav, indice) => {
      const dados = dadosGlobais[pav];
      const nomeBase = `Relatorio_${nomeArquivoPavilhao(pav)}`;
      setTimeout(() => {
        if (formato === "xlsx") {
          const wb = criarWorkbookRelatorio(dados, pav, false);
          if (!wb.SheetNames.length) {
            return;
          }
          XLSX.writeFile(wb, `${nomeBase}.xlsx`);
        } else {
          const csv = criarCSVRelatorio(dados, pav, false);
          baixarBlob(csv, "text/csv;charset=utf-8;", `${nomeBase}.csv`);
        }
      }, indice * 300);
    });
    modal.style.display = "none";
  };
}
(function (root) {
  'use strict';

  const TARIFA = Object.freeze({
    categoria: 'Pública 4.1',
    vigencia: '2026-07-20',
    minimoM3: 6,
    minimoAgua: 129.94,
    faixas: [{
      ate: 10,
      valorM3: 4.96
    }, {
      ate: 50,
      valorM3: 28.50
    }, {
      ate: null,
      valorM3: 33.60
    }],
    fonte: 'https://www.ba.gov.br/agersa/publicacoes/44420/resolucao-no-0012026'
  });
  const PADRAO = {
    nome: '',
    esgoto: 80
  };
  const centavos = x => Math.round((x + Number.EPSILON) * 100);
  function validarTarifa(t) {
    // O Firebase omite campos nulos. A última faixa sem limite superior permanece aberta.
    if (t && Array.isArray(t.faixas)) t = {
      ...t,
      faixas: t.faixas.map((f, i) => f && typeof f === 'object' ? {
        ...f,
        ...(i === t.faixas.length - 1 && f.ate == null ? {
          ate: null
        } : {})
      } : f)
    };
    if (!t || !Number.isFinite(t.minimoM3) || t.minimoM3 <= 0 || !Number.isFinite(t.minimoAgua) || t.minimoAgua < 0 || !Array.isArray(t.faixas) || !t.faixas.length) throw Error('Tabela tarifária inválida.');
    let anterior = t.minimoM3;
    t.faixas.forEach((f, i) => {
      if (!f || !Number.isFinite(f.valorM3) || f.valorM3 < 0 || (f.ate === null ? i !== t.faixas.length - 1 : !Number.isFinite(f.ate) || f.ate <= anterior)) throw Error('Faixas tarifárias inválidas.');
      anterior = f.ate;
    });
    if (anterior !== null) throw Error('A última faixa deve ter limite null.');
    return t;
  }
  function calcular(volumeM3, config = {}, tarifa = TARIFA) {
    tarifa = validarTarifa(tarifa);
    const c = {
      ...PADRAO,
      ...config
    };
    if (!Number.isFinite(volumeM3) || volumeM3 < 0) throw Error('Volume inválido.');
    if (!Number.isFinite(c.esgoto) || c.esgoto < 0 || c.esgoto > 100) throw Error('Esgoto deve estar entre 0 e 100%.');
    const parcelas = [{
      descricao: `Mínimo até ${tarifa.minimoM3} m³`,
      volumeM3: Math.min(volumeM3, tarifa.minimoM3),
      valor: tarifa.minimoAgua
    }];
    {
      let inicio = tarifa.minimoM3;
      for (const f of tarifa.faixas) {
        const fim = f.ate ?? Infinity;
        const volume = Math.max(0, Math.min(volumeM3, fim) - inicio);
        if (volume > 0) parcelas.push({
          descricao: `Excedente ${inicio}–${f.ate ?? '∞'} m³`,
          volumeM3: volume,
          valor: volume * f.valorM3
        });
        inicio = fim;
      }
    }
    const agua = centavos(parcelas.reduce((s, p) => s + p.valor, 0));
    const esgoto = centavos(agua / 100 * c.esgoto / 100);
    return {
      volumeM3,
      agua,
      esgoto,
      total: agua + esgoto,
      parcelas,
      config: c
    };
  }
  function distribuir(total, volumes) {
    const soma = volumes.reduce((s, v) => s + v, 0);
    // Se todos os volumes forem zero, o rateio é feito em partes iguais.
    const pesos = soma > 0 ? volumes.map(v => v / soma) : volumes.map(() => 1 / volumes.length);
    const parcelas = pesos.map(p => Math.floor(total * p));
    const ordem = pesos.map((p, i) => ({
      i,
      resto: total * p - parcelas[i]
    })).sort((a, b) => b.resto - a.resto || a.i - b.i);
    let falta = total - parcelas.reduce((s, v) => s + v, 0);
    for (let j = 0; j < falta; j++) parcelas[ordem[j % ordem.length].i]++;
    return parcelas;
  }
  function competenciaAtual() {
    const partes = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bahia',
      year: 'numeric',
      month: '2-digit'
    }).formatToParts(new Date());
    return partes.find(p => p.type === 'year').value + '-' + partes.find(p => p.type === 'month').value;
  }
  function resumo(dados, estado = {}, competencia = competenciaAtual()) {
    const tarifa = validarTarifa(estado.tarifa || TARIFA);
    const grupos = new Map();
    Object.keys(dados).sort().forEach(id => {
      const grupo = estado.vinculos?.[id] || `individual:${id}`;
      if (!grupos.has(grupo)) grupos.set(grupo, []);
      grupos.get(grupo).push(id);
    });
    const resultado = [];
    for (const [id, membros] of grupos) {
      const volumes = membros.map(p => {
        const v = dados[p]?.mesAtual;
        return v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v) / 1000;
      });
      const config = {
        ...PADRAO,
        ...estado.grupos?.[id]
      };
      if (volumes.includes(null)) {
        resultado.push({
          id,
          membros,
          config,
          indisponivel: true
        });
        continue;
      }
      const informado = config.volumesInformados?.[competencia];
      const extra = informado?.volumeM3 ?? 0;
      if (!Number.isFinite(extra) || extra < 0) throw Error('Volume informado inválido.');
      const pesos = extra > 0 ? [...volumes, extra] : volumes;
      const custo = calcular(pesos.reduce((s, v) => s + v, 0), config, tarifa);
      const aguas = distribuir(custo.agua, pesos),
        esgotos = distribuir(custo.esgoto, pesos);
      const externo = extra > 0 ? {
        nome: informado.nome || 'Outro pavilhão',
        volumeM3: extra,
        agua: aguas[membros.length],
        esgoto: esgotos[membros.length],
        total: aguas[membros.length] + esgotos[membros.length]
      } : null;
      resultado.push({
        id,
        membros,
        config,
        ...custo,
        externo,
        pavilhoes: membros.map((p, i) => ({
          id: p,
          volumeM3: volumes[i],
          agua: aguas[i],
          esgoto: esgotos[i],
          total: aguas[i] + esgotos[i]
        }))
      });
    }
    const totalCampo = campo => resultado.reduce((s, g) => s + (g.pavilhoes || []).reduce((v, p) => v + p[campo], 0), 0);
    return {
      tarifa,
      competencia,
      grupos: resultado,
      agua: totalCampo('agua'),
      esgoto: totalCampo('esgoto'),
      total: totalCampo('total'),
      indisponivel: resultado.some(g => g.indisponivel)
    };
  }
  function reagrupar(estado, selecionados, grupoId, config) {
    if (!selecionados.length) throw Error('Escolha pelo menos um pavilhão.');
    const novo = JSON.parse(JSON.stringify(estado || {}));
    novo.vinculos ||= {};
    novo.grupos ||= {};
    // Pavilhões retirados passam a ter matrícula individual e conservam o percentual de esgoto.
    for (const [p, g] of Object.entries(novo.vinculos)) {
      if (g === grupoId && !selecionados.includes(p)) {
        const individual = `p_${encodeURIComponent(p).replace(/\./g, '%2E')}`;
        novo.vinculos[p] = individual;
        novo.grupos[individual] = {
          esgoto: novo.grupos[grupoId]?.esgoto ?? 80,
          nome: ''
        };
      }
    }
    selecionados.forEach(p => {
      novo.vinculos[p] = grupoId;
    });
    novo.grupos[grupoId] = {
      ...config
    };
    const usados = new Set(Object.values(novo.vinculos));
    Object.keys(novo.grupos).forEach(g => {
      if (!usados.has(g)) delete novo.grupos[g];
    });
    return novo;
  }
  function periodosDisponiveis(dados, ids = Object.keys(dados)) {
    const chaves = new Set();
    ids.forEach(id => Object.keys(dados[id]?.historicoMes || {}).forEach(k => chaves.add(k)));
    return ['atual', ...Array.from(chaves).sort((a, b) => a.localeCompare(b, 'pt-BR', {
      numeric: true
    })).map(k => 'hist:' + k)];
  }
  function dadosPeriodo(dados, periodo) {
    if (periodo === 'atual') return dados;
    const chave = periodo.slice(5);
    return Object.fromEntries(Object.entries(dados).map(([id, d]) => [id, {
      ...d,
      mesAtual: d.historicoMes?.[chave] ?? null
    }]));
  }
  const api = {
    periodosDisponiveis,
    dadosPeriodo,
    competenciaAtual,
    TARIFA,
    PADRAO,
    validarTarifa,
    calcular,
    distribuir,
    resumo,
    reagrupar
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;else root.FinanceiroCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
(() => {
  'use strict';

  const F = window.FinanceiroCore;
  const dinheiro = c => new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  }).format(c / 100);
  const m3 = v => new Intl.NumberFormat('pt-BR', {
    maximumFractionDigits: 3
  }).format(v);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[c]);
  let autorizado = false,
    pronto = false,
    estado = {},
    erro = '',
    refConfig = null,
    sessao = 0,
    selecionado = null,
    revisaoEdicao = 0,
    competenciaEdicao = '';
  const painel = document.createElement('section');
  painel.id = 'financeiro-painel';
  painel.hidden = true;
  document.querySelector('#tela-principal main').append(painel);
  const card = document.createElement('section');
  card.id = 'financeiro-card';
  card.hidden = true;
  document.querySelector('#tela-detalhes main').append(card);
  const dialog = document.createElement('dialog');
  dialog.id = 'financeiro-dialog';
  document.body.append(dialog);
  const periodo = () => new Intl.DateTimeFormat('pt-BR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Bahia'
  }).format(new Date());
  const rotulo = g => g.config.nome || (g.membros.length > 1 ? 'Matrícula compartilhada' : 'Individual (padrão)');
  const externoHTML = g => g.externo ? `<div class="fin-rateio"><b>Total da matrícula: ${dinheiro(g.total)}</b><p>${esc(g.externo.nome)} — volume informado: ${m3(g.externo.volumeM3)} m³ (${m3(g.externo.volumeM3 * 1000)} L) · Parcela: ${dinheiro(g.externo.total)}</p><small>Essa parcela pertence ao volume informado e não entra no total dos pavilhões monitorados.</small></div>` : '';
  function detalhar(g, p) {
    if (g.indisponivel) return '';
    const tarifa = F.validarTarifa(estado.tarifa || F.TARIFA);
    const participacao = g.volumeM3 > 0 ? p.volumeM3 / g.volumeM3 : 1 / g.membros.length;
    return `<details data-fin-open="${esc(p.id)}"><summary>Ver cálculo por faixa e divisão do custo</summary>
        <p>Volume da matrícula: <b>${m3(g.volumeM3)} m³</b>. A tarifa mínima entra uma vez e os excedentes são cobrados por faixa.</p>
        <div class="fin-scroll"><table class="fin-calculo"><thead><tr><th>Faixa utilizada</th><th>Volume (m³)</th><th>Preço</th><th>Água</th></tr></thead><tbody>${g.parcelas.map((f, i) => `<tr><td>${esc(f.descricao)}</td><td>${m3(f.volumeM3)}</td><td>${i === 0 ? 'Valor mínimo' : dinheiro(Math.round(f.valor / f.volumeM3 * 100)) + '/m³'}</td><td>${dinheiro(Math.round(f.valor * 100))}</td></tr>`).join('')}</tbody></table></div>
        <p>Água da matrícula: <b>${dinheiro(g.agua)}</b> · Esgoto: ${g.config.esgoto}% × água = <b>${dinheiro(g.esgoto)}</b> · Total: <b>${dinheiro(g.total)}</b>.</p>
        <p>Este pavilhão: <b>${m3(p.volumeM3)} m³ (${m3(p.volumeM3 * 1000)} L)</b> · Participação: <b>${(participacao * 100).toLocaleString('pt-BR', {
      maximumFractionDigits: 4
    })}%</b>.</p>
        <p>Parcela atribuída: <b>${dinheiro(p.total)}</b>. O rateio é proporcional ao volume, incluindo o mínimo e o esgoto. Se todos os volumes forem zero, o mínimo é dividido igualmente entre os pavilhões monitorados.</p>
        ${externoHTML(g)}<small>Categoria ${esc(tarifa.categoria)} · Tarifa desde ${esc(tarifa.vigencia)}. Diferenças de centavos decorrem do arredondamento do rateio.</small></details>`;
  }
  function limpar() {
    autorizado = false;
    pronto = false;
    estado = {};
    erro = '';
    painel.hidden = true;
    card.hidden = true;
    painel.replaceChildren();
    card.replaceChildren();
    dialog.close();
    dialog.replaceChildren();
    if (refConfig) refConfig.off();
    refConfig = null;
  }
  firebase.auth().onAuthStateChanged(user => {
    const token = ++sessao;
    limpar();
    if (!user) return;
    autorizado = true;
    render();
    refConfig = db.ref('financeiro');
    refConfig.on('value', s => {
      if (token !== sessao || !autorizado) return;
      estado = s.val() || {};
      pronto = true;
      erro = '';
      render();
    }, e => {
      if (token !== sessao || !autorizado) return;
      pronto = false;
      erro = 'Não foi possível carregar as configurações financeiras. Confira as regras do Firebase.';
      render();
      console.error(e);
    });
  });
  function obter() {
    return F.resumo(dadosGlobais, estado);
  }
  function render() {
    if (!autorizado) return;
    painel.hidden = false;
    card.hidden = false;
    if (!pronto) {
      painel.textContent = erro || 'Carregando gestão financeira…';
      card.textContent = painel.textContent;
      return;
    }
    const abertos = new Set([...card.querySelectorAll('details[data-fin-open][open]')].map(e => e.dataset.finOpen));
    let r;
    try {
      r = obter();
    } catch (e) {
      const aviso = `<h3>Gestão financeira</h3><p>${esc(e.message)}</p><button type="button" data-restaurar>Restaurar tabela tarifária padrão</button><p>Restaura somente os preços e as faixas cadastrados no código. Preserva volumes, vínculos e percentual de esgoto.</p>`;
      painel.innerHTML = aviso;
      card.innerHTML = aviso;
      return;
    }
    painel.innerHTML = `<div class="fin-heading"><div><small>ADMINISTRAÇÃO</small><h2>Gestão financeira</h2><p>${esc(periodo())} · Custos estimados</p></div><button type="button" data-exportar>Baixar financeiro (.xlsx)</button></div>
        <div class="fin-valores"><div>Água<strong>${r.indisponivel ? '—' : dinheiro(r.agua)}</strong></div><div>Esgoto<strong>${r.indisponivel ? '—' : dinheiro(r.esgoto)}</strong></div><div>Total dos pavilhões monitorados<strong>${r.indisponivel ? '—' : dinheiro(r.total)}</strong></div></div>
        <div class="fin-scroll"><table><thead><tr><th>Pavilhão</th><th>Matrícula</th><th>Volume (m³)</th><th>Água</th><th>Esgoto</th><th>Total</th><th>Ajustes</th></tr></thead><tbody>${r.grupos.map(g => g.membros.map(id => {
      const p = g.pavilhoes?.find(p => p.id === id);
      return `<tr><td>${esc(id)}</td><td>${esc(rotulo(g))}</td><td>${p ? m3(p.volumeM3) : 'Indisponível'}</td><td>${p ? dinheiro(p.agua) : '—'}</td><td>${p ? dinheiro(p.esgoto) : '—'}</td><td>${p ? dinheiro(p.total) : '—'}</td><td><button type="button" data-config="${esc(id)}" aria-label="Configurar ${esc(id)}">⚙</button></td></tr>`;
    }).join('') + (g.externo ? `<tr class="fin-externo"><td>${esc(g.externo.nome)}<br><small>Volume informado · fora do total monitorado</small></td><td>${esc(rotulo(g))}</td><td>${m3(g.externo.volumeM3)}</td><td>${dinheiro(g.externo.agua)}</td><td>${dinheiro(g.externo.esgoto)}</td><td>${dinheiro(g.externo.total)}</td><td>—</td></tr>` : '')).join('')}</tbody></table></div>
        <details><summary>Totais por matrícula e critérios</summary><p>Mês civil · Categoria ${esc(r.tarifa.categoria)} · Tarifa desde ${esc(r.tarifa.vigencia)}. Rateio proporcional aos volumes; se todo o grupo registrar zero, o mínimo é dividido igualmente. Volumes informados entram na matrícula e têm parcela separada; não são somados ao total dos pavilhões monitorados. Não inclui encargos adicionais.</p>
        ${r.grupos.map(g => `<p><b>${esc(rotulo(g))}</b>: ${esc(g.membros.join(' + '))} — ${g.indisponivel ? 'Volume mensal indisponível' : dinheiro(g.total)} · Progressivo automático · Esgoto ${g.config.esgoto}%</p>${externoHTML(g)}`).join('')}
        <p>Os custos dependem dos volumes registrados. Os vínculos e as tarifas atuais não reconstituem automaticamente contas antigas.</p></details>`;
    const nome = pavilhaoAberto;
    if (nome === 'GERAL') {
      card.innerHTML = `<small>ADMINISTRAÇÃO · ${esc(periodo())}</small><h3>Custo estimado geral</h3><strong class="fin-total">${r.indisponivel ? '—' : dinheiro(r.total)}</strong><p>Soma dos pavilhões, sem duplicar as matrículas.</p><button data-exportar>Baixar financeiro (.xlsx)</button>`;
    } else {
      const g = r.grupos.find(g => g.membros.includes(nome));
      if (!g) {
        card.hidden = true;
        return;
      }
      const p = g.pavilhoes?.find(p => p.id === nome);
      card.innerHTML = `<div class="fin-heading"><h3>Custo estimado do mês</h3><button data-config="${esc(nome)}" aria-label="Configurar custo">⚙</button></div><strong class="fin-total">${p ? dinheiro(p.total) : '—'}</strong><p>${p ? `${m3(p.volumeM3)} m³ · Água ${dinheiro(p.agua)} · Esgoto ${dinheiro(p.esgoto)}` : 'Volume mensal indisponível'}</p><small>${esc(rotulo(g))} · Esgoto ${g.config.esgoto}% · Progressivo automático</small>${p ? detalhar(g, p) : ''}<p><button type="button" data-exportar="${esc(nome)}">Baixar financeiro deste pavilhão</button></p>${g.membros.length > 1 ? `<details><summary>Pavilhões vinculados</summary><p>${esc(g.membros.join(' · '))}</p></details>` : ''}`;
    }
    card.querySelectorAll('details[data-fin-open]').forEach(e => {
      e.open = abertos.has(e.dataset.finOpen);
    });
  }
  document.addEventListener('financeiro:atualizar', render);
  function abrir(id) {
    if (!autorizado || !pronto) return;
    const r = obter(),
      g = r.grupos.find(g => g.membros.includes(id));
    if (!g) return;
    selecionado = g;
    revisaoEdicao = estado.revisao || 0;
    competenciaEdicao = r.competencia;
    const c = g.config;
    dialog.innerHTML = `<form id="fin-form"><div class="fin-heading"><h2>Configuração financeira</h2><button type="button" data-fechar aria-label="Fechar">×</button></div>
        <p>As configurações valem para todos os pavilhões selecionados.</p>
        <label>Nome da matrícula ou grupo<input name="nome" maxlength="100" value="${esc(c.nome)}" placeholder="Individual (padrão)"></label>
        <p>Cálculo progressivo automático, com uma tarifa mínima por matrícula.</p>
        <details><summary>Informar volume de outro pavilhão</summary><p>Informe o volume acumulado de ${esc(periodo())}, em m³, de pavilhões desta matrícula que ainda não estão monitorados. O valor substitui a informação anterior do mês; não é somado a cada salvamento. Não inclua pavilhões já vinculados e medidos pelo sistema.</p>
        <label>Nome ou identificação<input name="externoNome" maxlength="100" value="${esc(c.volumesInformados?.[r.competencia]?.nome || '')}" placeholder="Outro pavilhão da mesma matrícula"></label>
        <label>Volume do mês (m³)<input name="externoVolume" type="text" inputmode="decimal" value="${c.volumesInformados?.[r.competencia]?.volumeM3 ?? 0}"></label>
        <p id="fin-previa-volume" class="fin-rateio"></p><small>Opcional: 0 remove o volume informado deste mês. O custo é distribuído proporcionalmente entre os volumes monitorados e o informado, apresentado separadamente. Este valor não será repetido automaticamente no mês seguinte.</small></details>
        <label>Esgoto<select name="esgotoOpcao"><option value="80">80% (padrão)</option><option value="45">45%</option><option value="0">0% — sem cobrança</option><option value="outro">Outro percentual</option></select></label>
        <label id="fin-personalizado">Percentual (%)<input name="esgoto" type="number" min="0" max="100" step="0.01" value="${c.esgoto}"></label>
        <details><summary>Vincular ou desvincular pavilhões</summary><p>Marque todos os integrantes desta matrícula. Um pavilhão só pode pertencer a uma matrícula. Os selecionados usarão a configuração deste formulário. Ao unir grupos, revise o volume informado: ele não soma automaticamente os valores dos grupos anteriores.</p><div class="fin-membros">${Object.keys(dadosGlobais).sort().map(p => `<label><input type="checkbox" name="pavilhoes" value="${esc(p)}" ${g.membros.includes(p) ? 'checked' : ''}>${esc(p)}</label>`).join('')}</div></details>
        <details><summary>Consultar tarifas utilizadas</summary><p>Categoria ${esc(r.tarifa.categoria)} · Vigência ${esc(r.tarifa.vigencia)}</p><p>Até ${m3(r.tarifa.minimoM3)} m³: ${dinheiro(Math.round(r.tarifa.minimoAgua * 100))}.</p>${r.tarifa.faixas.map((f, i) => `<p>${f.ate === null ? 'Acima de ' + m3(r.tarifa.faixas[i - 1].ate) : 'Acima de ' + (i === 0 ? m3(r.tarifa.minimoM3) : m3(r.tarifa.faixas[i - 1].ate)) + ' até ' + m3(f.ate)} m³: ${dinheiro(Math.round(f.valorM3 * 100))}/m³ excedente.</p>`).join('')}<small>Os volumes são informados no campo “Volume do mês”, acima. Esta tabela serve apenas para consulta.</small></details>
        <p id="fin-status" role="status"></p><div class="fin-heading"><button type="button" data-fechar>Cancelar</button><button type="submit">Salvar configurações</button></div></form>`;
    const form = dialog.querySelector('form');
    form.elements.esgotoOpcao.value = [80, 45, 0].includes(c.esgoto) ? String(c.esgoto) : 'outro';
    const atualizar = () => {
      dialog.querySelector('#fin-personalizado').hidden = form.elements.esgotoOpcao.value !== 'outro';
      const v = Number(form.elements.externoVolume.value.trim().replace(',', '.'));
      const previa = dialog.querySelector('#fin-previa-volume');
      if (Number.isFinite(v) && v >= 0) {
        const medido = (g.pavilhoes || []).reduce((a, p) => a + p.volumeM3, 0);
        const total = medido + v;
        const esgoto = Number(form.elements.esgotoOpcao.value === 'outro' ? form.elements.esgoto.value : form.elements.esgotoOpcao.value);
        if (Number.isFinite(esgoto) && esgoto >= 0 && esgoto <= 100) {
          const custo = F.calcular(total, {
            esgoto
          }, r.tarifa);
          previa.textContent = `Monitorados: ${m3(medido)} m³ (${m3(medido * 1000)} L). Informado: ${m3(v)} m³ (${m3(v * 1000)} L). Total da matrícula: ${dinheiro(custo.total)}. Participação dos monitorados: ${total > 0 ? (100 * medido / total).toLocaleString('pt-BR', {
            maximumFractionDigits: 4
          }) : 100}%.`;
        }
      } else previa.textContent = 'Informe o volume em m³, usando vírgula ou ponto decimal.';
    };
    form.addEventListener('input', atualizar);
    form.addEventListener('change', atualizar);
    atualizar();
    form.addEventListener('submit', salvar);
    dialog.showModal();
  }
  async function salvar(e) {
    e.preventDefault();
    if (!autorizado) return;
    const form = e.currentTarget,
      status = dialog.querySelector('#fin-status'),
      btn = form.querySelector('[type=submit]');
    try {
      const ids = [...form.querySelectorAll('[name=pavilhoes]:checked')].map(e => e.value);
      if (!ids.length) throw Error('Selecione ao menos um pavilhão.');
      const volume = Number(form.elements.externoVolume.value.trim().replace(',', '.'));
      if (!Number.isFinite(volume) || volume < 0) throw Error('Informe um volume válido em m³.');
      const competencia = F.competenciaAtual();
      if (competencia !== competenciaEdicao) throw Error('O mês mudou. Feche e abra os ajustes antes de salvar.');
      const volumesInformados = {
        ...selecionado.config.volumesInformados
      };
      if (volume > 0) volumesInformados[competencia] = {
        nome: form.elements.externoNome.value.trim() || 'Outro pavilhão',
        volumeM3: volume
      };else delete volumesInformados[competencia];
      const config = {
        nome: form.elements.nome.value.trim(),
        esgoto: Number(form.elements.esgotoOpcao.value === 'outro' ? form.elements.esgoto.value : form.elements.esgotoOpcao.value),
        volumesInformados
      };
      const tarifa = F.validarTarifa(estado.tarifa || F.TARIFA);
      F.calcular(0, config, tarifa);
      const grupoId = selecionado.id.startsWith('individual:') ? db.ref('financeiro/grupos').push().key : selecionado.id;
      const uid = firebase.auth().currentUser?.uid;
      if (!uid) throw Error('Entre novamente.');
      const alvo = F.reagrupar(estado, ids, grupoId, config);
      alvo.tarifa = tarifa;
      alvo.revisao = revisaoEdicao + 1;
      alvo.atualizadoPor = uid;
      alvo.atualizadoEm = Date.now();
      // A transação preserva alterações simultâneas de outros gestores.
      btn.disabled = true;
      status.textContent = 'Salvando…';
      const result = await db.ref('financeiro').transaction(atual => {
        if ((atual?.revisao || 0) !== revisaoEdicao) return;
        return alvo;
      }, undefined, false);
      if (!result.committed) throw Error('Outro administrador alterou a configuração. Feche e abra os ajustes novamente.');
      dialog.close();
    } catch (err) {
      status.textContent = err.message;
      btn.disabled = false;
    }
  }
  async function restaurar() {
    if (!autorizado || !firebase.auth().currentUser) return;
    if (!confirm('Restaurar os preços e faixas padrão? Volumes, vínculos e esgoto serão mantidos.')) return;
    const uid = firebase.auth().currentUser.uid;
    try {
      await db.ref('financeiro').transaction(atual => ({
        ...atual,
        tarifa: F.TARIFA,
        revisao: (atual?.revisao || 0) + 1,
        atualizadoPor: uid,
        atualizadoEm: Date.now()
      }), undefined, false);
    } catch (e) {
      alert('Não foi possível restaurar a tabela: ' + e.message);
    }
  }
  function rotuloPeriodo(key) {
    if (key === 'atual') return periodo() + ' (em andamento)';
    const label = key.slice(5);
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(label) ? label : label + ' (ano não informado)';
  }
  function exportar(id = '') {
    if (!autorizado || !pronto) return;
    dialog.innerHTML = `<form id="fin-export-form"><div class="fin-heading"><h2>Relatório financeiro</h2><button type="button" data-fechar>×</button></div>
        <label>Pavilhão<select name="pavilhao"><option value="">Todos os pavilhões</option>${Object.keys(dadosGlobais).sort().map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}</select></label>
        <label>Período<select name="periodo"></select></label>
        <p>Os meses anteriores são estimativas recalculadas com as tarifas, o esgoto e os vínculos atuais. Não são faturas históricas.</p><p>Quando o histórico traz apenas o nome do mês, o relatório mantém “ano não informado”. Meses ausentes não são preenchidos com zero.</p>
        <p id="fin-status" role="status"></p><button type="submit">Baixar Excel</button></form>`;
    const form = dialog.querySelector('form');
    form.elements.pavilhao.value = id;
    const atualizar = () => {
      const ids = form.elements.pavilhao.value ? [form.elements.pavilhao.value] : Object.keys(dadosGlobais);
      form.elements.periodo.innerHTML = F.periodosDisponiveis(dadosGlobais, ids).map(k => `<option value="${esc(k)}">${esc(rotuloPeriodo(k))}</option>`).join('') + '<option value="todos">Atual + todos os meses disponíveis</option>';
    };
    form.elements.pavilhao.addEventListener('change', atualizar);
    atualizar();
    form.addEventListener('submit', e => {
      e.preventDefault();
      try {
        baixar(form.elements.pavilhao.value, form.elements.periodo.value);
        dialog.close();
      } catch (e) {
        dialog.querySelector('#fin-status').textContent = e.message;
      }
    });
    dialog.showModal();
  }
  function baixar(id, escolha) {
    if (!autorizado || !pronto) return;
    if (!window.XLSX) throw Error('A biblioteca de Excel não carregou. Atualize a página e tente novamente.');
    const ids = id ? [id] : Object.keys(dadosGlobais);
    const periodos = escolha === 'todos' ? F.periodosDisponiveis(dadosGlobais, ids) : [escolha];
    const linhas = [],
      grupos = [],
      informados = [],
      faixas = [];
    for (const key of periodos) {
      const competencia = key === 'atual' ? F.competenciaAtual() : key.slice(5);
      const r = F.resumo(F.dadosPeriodo(dadosGlobais, key), estado, competencia);
      for (const g of r.grupos.filter(g => !id || g.membros.includes(id))) {
        const label = rotuloPeriodo(key);
        grupos.push([label, rotulo(g), g.membros.join(' + '), g.volumeM3 ?? null, g.agua === undefined ? null : g.agua / 100, g.esgoto === undefined ? null : g.esgoto / 100, g.total === undefined ? null : g.total / 100]);
        for (const nome of g.membros.filter(p => !id || p === id)) {
          const p = g.pavilhoes?.find(p => p.id === nome);
          linhas.push([label, nome, rotulo(g), p?.volumeM3 ?? null, p ? p.agua / 100 : null, g.config.esgoto / 100, p ? p.esgoto / 100 : null, p ? p.total / 100 : null, p ? key === 'atual' ? 'Mês em andamento' : 'Recalculado com configuração atual' : 'Sem dados suficientes na matrícula']);
        }
        if (g.externo) informados.push([label, rotulo(g), g.externo.nome, g.externo.volumeM3, g.externo.agua / 100, g.externo.esgoto / 100, g.externo.total / 100]);
        (g.parcelas || []).forEach((f, i) => faixas.push([label, rotulo(g), f.descricao, f.volumeM3, i === 0 ? null : f.valor / f.volumeM3, f.valor]));
      }
    }
    const wb = XLSX.utils.book_new();
    function aba(nome, headers, rows, widths, formatos = {}) {
      const nota = 'Estimativa por volume • Tarifa e vínculos atuais • Valores em reais';
      const ws = XLSX.utils.aoa_to_sheet([['UFRB — MONITORAMENTO DE ÁGUA'], [nome + ' — ' + (id || 'Todos os pavilhões')], [nota], [], headers, ...rows]);
      const n = headers.length;
      ws['!merges'] = [0, 1, 2].map(r => ({
        s: {
          r,
          c: 0
        },
        e: {
          r,
          c: n - 1
        }
      }));
      ws['!cols'] = widths.map(wch => ({
        wch
      }));
      ws['!rows'] = [{
        hpt: 27
      }, {
        hpt: 27
      }, {
        hpt: 28
      }, {
        hpt: 10
      }, {
        hpt: 32
      }, ...rows.map(() => ({
        hpt: 33
      }))];
      ws['!autofilter'] = {
        ref: XLSX.utils.encode_range({
          s: {
            r: 4,
            c: 0
          },
          e: {
            r: 4 + rows.length,
            c: n - 1
          }
        })
      };
      for (let r = 0; r < 5 + rows.length; r++) for (let c = 0; c < n; c++) {
        const a = XLSX.utils.encode_cell({
          r,
          c
        });
        const cell = ws[a];
        if (!cell) continue;
        cell.s = {
          font: {
            name: 'Calibri',
            sz: 11,
            color: {
              rgb: '26334A'
            }
          },
          alignment: {
            vertical: 'center',
            wrapText: true
          },
          fill: {
            fgColor: {
              rgb: r >= 5 && r % 2 ? 'F3F5F9' : 'FFFFFF'
            }
          }
        };
        if (r === 0 || r === 4) cell.s = {
          ...cell.s,
          font: {
            name: 'Calibri',
            sz: r === 0 ? 16 : 11,
            bold: true,
            color: {
              rgb: 'FFFFFF'
            }
          },
          fill: {
            fgColor: {
              rgb: '29166F'
            }
          }
        };
        if (r === 1) cell.s.font = {
          name: 'Calibri',
          sz: 13,
          bold: true,
          color: {
            rgb: '29166F'
          }
        };
        if (r >= 5 && typeof cell.v === 'number') cell.z = formatos[c] || '#,##0.00';
      }
      XLSX.utils.book_append_sheet(wb, ws, nome);
    }
    const moeda = '"R$" #,##0.00';
    aba('Pavilhões', ['Período', 'Pavilhão', 'Matrícula', 'Volume (m³)', 'Água (R$)', 'Esgoto (%)', 'Esgoto (R$)', 'Total (R$)', 'Situação'], linhas, [28, 38, 28, 16, 18, 15, 18, 18, 40], {
      3: '#,##0.000',
      4: moeda,
      5: '0.00%',
      6: moeda,
      7: moeda
    });
    aba('Matrículas', ['Período', 'Matrícula', 'Pavilhões vinculados', 'Volume total (m³)', 'Água (R$)', 'Esgoto (R$)', 'Total (R$)'], grupos, [28, 28, 50, 20, 18, 18, 18], {
      3: '#,##0.000',
      4: moeda,
      5: moeda,
      6: moeda
    });
    aba('Cálculo por faixa', ['Período', 'Matrícula', 'Faixa', 'Volume (m³)', 'Preço por m³ (R$)', 'Água (R$)'], faixas, [28, 28, 32, 18, 22, 18], {
      3: '#,##0.000',
      4: moeda,
      5: moeda
    });
    if (informados.length) aba('Volumes informados', ['Período', 'Matrícula', 'Identificação', 'Volume (m³)', 'Água (R$)', 'Esgoto (R$)', 'Total (R$)'], informados, [28, 28, 38, 18, 18, 18, 18], {
      3: '#,##0.000',
      4: moeda,
      5: moeda,
      6: moeda
    });
    const tarifa = F.validarTarifa(estado.tarifa || F.TARIFA);
    aba('Critérios', ['Item', 'Descrição'], [['Gerado em', new Date().toLocaleString('pt-BR', {
      timeZone: 'America/Bahia'
    })], ['Escopo', id || 'Todos os pavilhões'], ['Categoria e tarifa', tarifa.categoria + ' — vigência ' + tarifa.vigencia], ['Fonte da tarifa', tarifa.fonte], ['Rateio', 'Uma tarifa mínima por matrícula; divisão proporcional ao volume, incluindo o volume externo informado. Se todos registrarem zero, mínimo dividido igualmente.'], ['Histórico', 'Estimativas históricas usam tarifas, esgoto e vínculos atuais. Não representam a configuração aplicada no passado.'], ['Meses sem ano', 'Rótulos como Jan ou Out são preservados sem atribuição de ano. Não demonstram que houve monitoramento completo do mês.'], ['Volume externo histórico', 'Só entra quando há registro salvo para a competência exata AAAA-MM. Para histórico sem ano, não é possível associá-lo.'], ['Escopo individual', 'A aba Pavilhões contém apenas o escolhido. Matrículas e Cálculo por faixa mostram o grupo completo necessário ao rateio. Não somar esses totais novamente.'], ['Disponibilidade', 'Campo ausente aparece em branco; zero registrado é mantido e pode gerar cobrança mínima.'], ['Períodos', 'O mês atual usa mesAtual. O histórico usa historicoMes. Não some o mês atual a um histórico de mesmo mês sem confirmar a competência.']], [30, 110]);
    XLSX.writeFile(wb, `financeiro-${(id || 'todos').replace(/[^a-zA-Z0-9_-]/g, '_')}-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }
  [painel, card, dialog].forEach(el => el.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-restaurar')) restaurar();
    if (b.hasAttribute('data-config')) abrir(b.dataset.config);
    if (b.hasAttribute('data-exportar')) exportar(b.dataset.exportar || '');
    if (b.hasAttribute('data-fechar')) dialog.close();
  }));
})();
