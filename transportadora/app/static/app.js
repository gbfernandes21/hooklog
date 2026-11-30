const TOKEN_KEY = "hooklog_token_transportadora";

const btnSair = document.getElementById("btnSair");
const telaLogin = document.getElementById("telaLogin");
const telaPrincipal = document.getElementById("telaPrincipal");
const formLogin = document.getElementById("formLogin");
const msgErroLogin = document.getElementById("msgErroLogin");
const msgSucesso = document.getElementById("msgSucesso");
const msgErro = document.getElementById("msgErro");
const btnAtualizar = document.getElementById("btnAtualizar");
const ultimaAtualizacao = document.getElementById("ultimaAtualizacao");

let intervaloPolling = null;
let requisicaoEmAndamento = false;
let timeoutSucesso = null;
let codigoEntregaModal = null;
let promisePolling = null;

function limparMensagens() {
  msgSucesso.textContent = "";
  msgSucesso.classList.add("d-none");
  msgErro.textContent = "";
  msgErro.classList.add("d-none");
  if (timeoutSucesso) {
    clearTimeout(timeoutSucesso);
    timeoutSucesso = null;
  }
}

function mostrarErro(elemento, texto) {
  elemento.textContent = texto;
  elemento.classList.remove("d-none");
}

function esconderErro(elemento) {
  elemento.classList.add("d-none");
}

function mostrarSucesso(texto) {
  limparMensagens();
  msgSucesso.textContent = texto;
  msgSucesso.classList.remove("d-none");
  timeoutSucesso = setTimeout(() => esconderErro(msgSucesso), 3000);
}

function estaLogado() {
  return !!sessionStorage.getItem(TOKEN_KEY);
}

function mostrarTelaLogin() {
  telaLogin.classList.remove("d-none");
  telaPrincipal.classList.add("d-none");
  btnSair.classList.add("d-none");
  if (intervaloPolling) {
    clearInterval(intervaloPolling);
    intervaloPolling = null;
  }
}

function mostrarTelaPrincipal() {
  telaLogin.classList.add("d-none");
  telaPrincipal.classList.remove("d-none");
  btnSair.classList.remove("d-none");
}

async function login(email, senha) {
  const corpo = new URLSearchParams();
  corpo.append("username", email);
  corpo.append("password", senha);

  const resposta = await fetch("autenticacao/login", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: corpo,
  });

  if (!resposta.ok) {
    const erro = await resposta.json();
    throw new Error(erro.detalhe || "Credenciais inválidas");
  }

  const dados = await resposta.json();
  sessionStorage.setItem(TOKEN_KEY, dados.access_token);
}

async function requisicaoAutenticada(caminho, opcoes = {}) {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const headers = {
    ...(opcoes.headers || {}),
    Authorization: `Bearer ${token}`,
  };
  return fetch(caminho, { ...opcoes, headers });
}

function formatarBrasilia(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "medium",
  });
}

function horaAgora() {
  return new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function marcarAtualizada() {
  if (ultimaAtualizacao) {
    ultimaAtualizacao.textContent = `Atualizado às ${horaAgora()}`;
  }
}

function seloParaStatus(status) {
  const classes = {
    REGISTRO_PENDENTE: "selo-pendente",
    FALHA_NO_REGISTRO: "selo-falha",
    AGUARDANDO_ENVIO: "selo-pendente",
    POSTADO: "selo-pendente",
    EM_TRANSITO: "selo-enviado",
    SAIU_PARA_ENTREGA: "selo-enviado",
    ENTREGUE: "selo-enviado",
  };
  return classes[status] || "selo-padrao";
}

async function carregarRemessas() {
  const resposta = await requisicaoAutenticada("remessas");
  if (resposta.status === 401) {
    pararPolling();
    sessionStorage.removeItem(TOKEN_KEY);
    mostrarTelaLogin();
    return;
  }
  if (!resposta.ok) {
    throw new Error("Erro ao carregar remessas");
  }
  const remessas = await resposta.json();

  const tbody = document.getElementById("tbodyRemessas");
  tbody.innerHTML = "";
  document.getElementById("badgeContagem").textContent = remessas.length;

  for (const remessa of remessas) {
    const linha = document.createElement("tr");
    const proximo = remessa.proximo_status;
    const recebidoPor = remessa.recebido_por || "-";
    const entregueEm = remessa.entregue_em
      ? formatarBrasilia(remessa.entregue_em)
      : "-";
    let botoesAcao = "";

    if (proximo === "ENTREGUE") {
      botoesAcao = `
        <button class="btn btn-sm btn-primary btn-entregar" data-codigo="${remessa.codigo_rastreio}">Entregar</button>
      `;
    } else if (proximo) {
      botoesAcao = `
        <button class="btn btn-sm btn-primary btn-avancar" data-codigo="${remessa.codigo_rastreio}" data-status="${proximo}">${proximo}</button>
      `;
    } else {
      botoesAcao = `<span class="text-muted">--</span>`;
    }

    linha.innerHTML = `
      <td><span class="codigo-rastreio">${remessa.codigo_rastreio}</span></td>
      <td>${remessa.vendedor}</td>
      <td class="text-center">${recebidoPor}</td>
      <td class="text-center">${entregueEm}</td>
      <td><span class="selo-status ${seloParaStatus(remessa.status)}">${remessa.status}</span></td>
      <td class="text-center">${botoesAcao}</td>
    `;
    tbody.appendChild(linha);
  }
}

async function avancarStatus(codigo, novoStatus, btn) {
  if (requisicaoEmAndamento) return;
  requisicaoEmAndamento = true;
  if (btn) btn.disabled = true;
  try {
    const resp = await requisicaoAutenticada(`remessas/${codigo}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: novoStatus }),
    });
    if (resp.status === 401) {
      pararPolling();
      sessionStorage.removeItem(TOKEN_KEY);
      mostrarTelaLogin();
      return;
    }
    if (resp.status === 409) {
      const erro = await resp.json();
      if (erro.codigo === "TRANSICAO_INVALIDA") {
        limparMensagens();
        mostrarErro(msgErro, "A remessa já foi atualizada. Lista recarregada.");
        await carregarRemessas();
        await carregarLogs();
        return;
      }
      limparMensagens();
      mostrarErro(msgErro, `Erro: ${erro.detalhe || "falha ao avançar status"}`);
      await carregarRemessas();
      await carregarLogs();
      return;
    }
    if (!resp.ok) {
      const erro = await resp.json();
      limparMensagens();
      mostrarErro(msgErro, `Erro: ${erro.detalhe || "falha ao avançar status"}`);
      await carregarRemessas();
      await carregarLogs();
      return;
    }
    limparMensagens();
    esconderErro(msgErro);
    await carregarRemessas();
    await carregarLogs();
    mostrarSucesso("Status atualizado.");
  } catch (erro) {
    limparMensagens();
    mostrarErro(msgErro, erro.message);
  } finally {
    requisicaoEmAndamento = false;
    if (btn) btn.disabled = false;
  }
}

async function finalizarEntrega(codigo, recebidoPor) {
  if (requisicaoEmAndamento) return;
  requisicaoEmAndamento = true;
  const btnConfirmar = document.getElementById("btnConfirmarEntrega");
  const inputRecebidoPor = document.getElementById("inputRecebidoPor");
  if (btnConfirmar) btnConfirmar.disabled = true;
  if (inputRecebidoPor) inputRecebidoPor.disabled = true;
  try {
    const resp = await requisicaoAutenticada(`remessas/${codigo}/entregar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recebido_por: recebidoPor }),
    });
    if (resp.status === 401) {
      pararPolling();
      sessionStorage.removeItem(TOKEN_KEY);
      mostrarTelaLogin();
      return;
    }
    if (resp.status === 409) {
      const erro = await resp.json();
      if (erro.codigo === "TRANSICAO_INVALIDA") {
        limparMensagens();
        mostrarErro(msgErro, "A remessa já foi atualizada. Lista recarregada.");
        await carregarRemessas();
        await carregarLogs();
        return;
      }
      limparMensagens();
      mostrarErro(msgErro, `Erro: ${erro.detalhe || "falha ao entregar"}`);
      await carregarRemessas();
      await carregarLogs();
      return;
    }
    if (!resp.ok) {
      const erro = await resp.json();
      limparMensagens();
      mostrarErro(msgErro, `Erro: ${erro.detalhe || "falha ao entregar"}`);
      await carregarRemessas();
      await carregarLogs();
      return;
    }
    const modal = bootstrap.Modal.getInstance(document.getElementById("modalEntrega"));
    modal.hide();
    limparMensagens();
    esconderErro(msgErro);
    await carregarRemessas();
    await carregarLogs();
    mostrarSucesso("Entrega realizada.");
  } catch (erro) {
    limparMensagens();
    mostrarErro(msgErro, erro.message);
  } finally {
    requisicaoEmAndamento = false;
    if (btnConfirmar) btnConfirmar.disabled = false;
    if (inputRecebidoPor) inputRecebidoPor.disabled = false;
  }
}

function registrarListeners() {
  const tbodyRemessas = document.getElementById("tbodyRemessas");
  tbodyRemessas.addEventListener("click", (evento) => {
    const btnAvancar = evento.target.closest(".btn-avancar");
    if (btnAvancar) {
      const codigo = btnAvancar.dataset.codigo;
      const novoStatus = btnAvancar.dataset.status;
      avancarStatus(codigo, novoStatus, btnAvancar);
      return;
    }
    const btnEntregar = evento.target.closest(".btn-entregar");
    if (btnEntregar) {
      const codigo = btnEntregar.dataset.codigo;
      codigoEntregaModal = codigo;
      document.getElementById("inputCodigoEntrega").value = codigo;
      document.getElementById("inputRecebidoPor").value = "";
      const modal = new bootstrap.Modal(document.getElementById("modalEntrega"));
      modal.show();
      return;
    }
  });

  document.getElementById("btnConfirmarEntrega").addEventListener("click", async () => {
    const codigo = codigoEntregaModal || document.getElementById("inputCodigoEntrega").value;
    const recebidoPor = document.getElementById("inputRecebidoPor").value || undefined;
    await finalizarEntrega(codigo, recebidoPor);
  });
}

async function reenviarEvento(id, btn) {
  if (requisicaoEmAndamento) return;
  requisicaoEmAndamento = true;
  if (btn) btn.disabled = true;
  try {
    const resp = await requisicaoAutenticada(`logs-webhook/${id}/reenviar`, {
      method: "POST",
    });
    if (resp.status === 401) {
      pararPolling();
      sessionStorage.removeItem(TOKEN_KEY);
      mostrarTelaLogin();
      return;
    }
    if (!resp.ok) {
      const erro = await resp.json();
      limparMensagens();
      mostrarErro(msgErro, `Erro: ${erro.detalhe || "falha ao reenviar"}`);
      return;
    }
    limparMensagens();
    esconderErro(msgErro);
    mostrarSucesso("Evento reenviado com sucesso.");
    await carregarLogs();
  } catch (erro) {
    limparMensagens();
    mostrarErro(msgErro, erro.message);
  } finally {
    requisicaoEmAndamento = false;
    if (btn) btn.disabled = false;
  }
}

async function carregarLogs() {
  const resposta = await requisicaoAutenticada("logs-webhook");
  if (resposta.status === 401) {
    pararPolling();
    sessionStorage.removeItem(TOKEN_KEY);
    mostrarTelaLogin();
    return;
  }
  if (!resposta.ok) {
    throw new Error("Erro ao carregar log de webhooks");
  }
  const eventos = await resposta.json();

  const tbody = document.getElementById("tbodyLogs");
  tbody.innerHTML = "";

  for (const evento of eventos) {
    const linha = document.createElement("tr");
    const classeEstado = {
      PENDENTE: "selo-pendente",
      ENVIADO: "selo-enviado",
      FALHA: "selo-falha",
    }[evento.estado] || "selo-padrao";

    const botoesAcao = evento.estado !== "ENVIADO"
      ? `<button class="btn btn-sm btn-outline-primary btn-reenviar" data-id="${evento.id}">reenviar</button>`
      : `<span class="text-muted">--</span>`;

    linha.innerHTML = `
      <td>${evento.id}</td>
      <td><span class="codigo-rastreio">${evento.codigo_rastreio}</span></td>
      <td>${evento.tipo_evento}</td>
      <td class="text-center"><span class="selo-status ${classeEstado}">${evento.estado}</span></td>
      <td class="text-center">${evento.total_tentativas}</td>
      <td class="text-center">${evento.ultimo_status_http ?? "-"}</td>
      <td>${evento.ultimo_erro ?? "-"}</td>
      <td>${formatarBrasilia(evento.criado_em)}</td>
      <td class="text-center">${formatarBrasilia(evento.enviado_em)}</td>
      <td class="text-end">${botoesAcao}</td>
    `;
    tbody.appendChild(linha);
  }
}

function registrarListenersLogs() {
  const tbodyLogs = document.getElementById("tbodyLogs");
  tbodyLogs.addEventListener("click", (evento) => {
    const btnReenviar = evento.target.closest(".btn-reenviar");
    if (btnReenviar) {
      const id = btnReenviar.dataset.id;
      reenviarEvento(id, btnReenviar);
      return;
    }
  });
}

async function atualizarDados() {
  if (promisePolling) return promisePolling;
  promisePolling = (async () => {
    await carregarRemessas();
    await carregarLogs();
    marcarAtualizada();
  })();
  try {
    await promisePolling;
  } finally {
    promisePolling = null;
  }
}

function iniciarPolling() {
  pararPolling();
  intervaloPolling = setInterval(() => {
    atualizarDados().catch(() => {
      // evita que um erro de rede derrube o polling automático
    });
  }, 3000);
}

function pararPolling() {
  if (intervaloPolling) {
    clearInterval(intervaloPolling);
    intervaloPolling = null;
  }
}

formLogin.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  esconderErro(msgErroLogin);
  const email = formLogin.elements.email.value.trim();
  const senha = formLogin.elements.senha.value.trim();
  try {
    await login(email, senha);
    mostrarTelaPrincipal();
    await atualizarDados();
    iniciarPolling();
  } catch (erro) {
    mostrarErro(msgErroLogin, erro.message);
  }
});

btnSair.addEventListener("click", () => {
  sessionStorage.removeItem(TOKEN_KEY);
  pararPolling();
  formLogin.reset();
  mostrarTelaLogin();
});

btnAtualizar.addEventListener("click", async () => {
  btnAtualizar.disabled = true;
  btnAtualizar.textContent = "Atualizando...";
  try {
    await atualizarDados();
    mostrarSucesso("Dados atualizados.");
  } catch (erro) {
    mostrarErro(msgErro, erro.message);
  } finally {
    btnAtualizar.disabled = false;
    btnAtualizar.textContent = "Atualizar agora";
  }
});

// Inicializacao
if (estaLogado()) {
  mostrarTelaPrincipal();
  registrarListeners();
  registrarListenersLogs();
  atualizarDados().catch(() => {
    sessionStorage.removeItem(TOKEN_KEY);
    mostrarTelaLogin();
  });
  iniciarPolling();
} else {
  mostrarTelaLogin();
}
