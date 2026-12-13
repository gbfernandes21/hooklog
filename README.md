<div align="center">
  <img src="frontend/public/logo-horizontal.svg" alt="HookLog" width="260">
</div>

# HookLog

Projeto Final da disciplina Sistemas Distribuídos. Ministrada pelo Professor Msc. Adriano Antunes Prates.

Autor do projeto: Gabriel Fernandes dos Santos.

## Visão Geral

Este projeto consiste no desenvolvimento de uma plataforma distribuída de monitoramento e
processamento assíncrono de encomendas, inspirada em sistemas reais de rastreamento de entregas,
com fins exclusivamente didáticos.

O objetivo principal é demonstrar, de forma prática, a aplicação dos conceitos fundamentais de
Sistemas Distribuídos: comunicação assíncrona, desacoplamento de serviços, tolerância a falhas,
consistência eventual e arquitetura orientada a eventos.

A aplicação expõe uma API REST que permite a autenticação de usuários e o cadastro de encomendas.
Cada encomenda é registrada em um serviço independente que simula uma transportadora; as mudanças
de status **não** são processadas de forma síncrona na requisição do usuário. Quando o `ADMIN`
altera o status de uma remessa, o serviço da transportadora grava um evento na **mesma transação**
da mudança (padrão *transactional outbox*) e o envia ao monitoramento por **webhook assinado com
HMAC-SHA256** e timestamp. O monitoramento valida a assinatura, a idempotência (`id_evento`) e a
transição de status, e então atualiza o banco. O usuário consulta o andamento pela interface, que
se atualiza por **polling** a cada 5 s (3 s na tela da transportadora), mantendo a experiência
responsiva mesmo sob carga.

## Arquitetura do Sistema

O sistema combina uma **arquitetura em camadas** dentro de cada serviço com uma **arquitetura
distribuída e orientada a eventos** entre os dois serviços.

**Arquitetura em camadas (interna a cada serviço).** Cada serviço FastAPI é organizado em quatro
camadas, com dependência unidirecional:

- **API (`app/api/`)**: valida a entrada, chama um service e devolve o schema. Sem SQL e sem regra
  de negócio.
- **Services (`app/services/`)**: concentram as regras de negócio (máquina de estados, verificação
  HMAC, idempotência) e levantam erros de domínio.
- **Repositories (`app/repositories/`)**: único lugar com consultas SQLAlchemy.
- **Models (`app/models/`)**: mapeamento das tabelas com SQLAlchemy.

**Arquitetura distribuída (entre os serviços).** No nível do sistema há dois serviços independentes
e um banco de dados por serviço:

- **API REST do Monitoramento (FastAPI)**: autenticação, controle de acesso, CRUD das encomendas do
  `USER`, visão do `ADMIN` e recebimento de webhooks.
- **Serviço da Transportadora (FastAPI)**: simulador de remessas, mudança de status, fila de eventos
  e emissão de webhooks.
- **Webhook assinado (HMAC-SHA256 + timestamp)**: comunicação assíncrona entre os dois serviços.
- **PostgreSQL**: um banco por serviço, sem acesso cruzado.
- **Gateway nginx**: ponto único de entrada (frontend, `/api/` e `/transportadora/`).
- **Docker & Docker Compose**: containerização e orquestração local.

Todos os componentes são executados de forma isolada e integrada por meio de contêineres Docker.
O frontend e a tela da transportadora conversam apenas com o gateway; a comunicação entre os
serviços usa a rede interna do Docker.

### Diagrama de arquitetura

```mermaid
flowchart TB
    N["Navegador<br/>(USER e ADMIN)"]
    subgraph DOCKER["Rede interna do Docker"]
        G["Gateway nginx :80<br/>publicado em :8080"]
        F["Frontend React<br/>(build estático no nginx)"]
        M["Monitoramento<br/>FastAPI :8000"]
        BDM[("PostgreSQL<br/>monitoramento")]
        T["Transportadora<br/>FastAPI :8001"]
        BDT[("PostgreSQL<br/>transportadora")]
    end
    N -->|"HTTP :8080"| G
    G -->|"serve"| F
    G -->|"proxy /api/ · REST + JWT<br/>polling 5 s"| M
    G -->|"proxy /transportadora/ · JWT<br/>polling 3 s"| T
    M -->|"asyncpg + SQLAlchemy"| BDM
    T -->|"asyncpg + SQLAlchemy"| BDT
    M -->|"REST + X-Chave-Api<br/>POST /remessas"| T
    T -->|"webhook + HMAC + timestamp<br/>POST /webhooks/transportadora"| M
```

### Diagrama de sequência

```mermaid
sequenceDiagram
    actor U as USER
    participant F as Frontend
    participant M as Monitoramento
    participant T as Transportadora
    actor A as ADMIN
    participant BD as PostgreSQL

    U->>F: Cadastra encomenda
    F->>M: POST /encomendas (JWT)
    M->>M: Salva como REGISTRO_PENDENTE (transação)
    alt Transportadora disponível
        M->>T: POST /remessas (X-Chave-Api)
        T-->>M: 201 remessa registrada
        M->>M: status AGUARDANDO_ENVIO
    else Transportadora indisponível
        M->>M: REGISTRO_PENDENTE + backoff
        Note over M: rotina de registro tenta de novo a cada 5 s
    end
    M-->>F: 201 Encomenda
    A->>T: POST /remessas/{codigo}/status (JWT)
    T->>BD: Transação: atualiza remessa + evento outbox PENDENTE
    T-->>A: 200 (não espera o webhook)
    T->>M: POST /webhooks/transportadora (HMAC + timestamp)
    alt Monitoramento fora do ar
        T->>T: retry com backoff (1, 2, 4, 8 s)
    else Monitoramento no ar
        M->>M: valida assinatura, idempotência e transição
        M->>BD: atualiza status + histórico + eventos_processados
        M-->>T: 200 aplicado
    end
    F->>M: GET /encomendas (polling 5 s)
    M-->>F: lista com o novo status
    F-->>U: tela atualiza sozinha
```

### Estrutura de pastas

```text
hooklog/
├── frontend/                        # Interface React do USER e do ADMIN
│   ├── public/                      # Logos e favicon em SVG
│   ├── src/                         # Código-fonte TypeScript e React
│   │   ├── api/                     # Cliente HTTP (base /api) e chamadas à API
│   │   ├── auth/                    # Contexto de autenticação e rotas protegidas
│   │   ├── components/              # Componentes de UI (abas, modal, selo, navbar)
│   │   ├── hooks/                   # Hooks TanStack Query (polling de 5 s)
│   │   ├── pages/                   # Páginas (login, registro, encomendas, admin)
│   │   ├── types/                   # Tipos TypeScript
│   │   └── utils/                   # Utilitários (datas, erros)
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   ├── tsconfig.json
│   └── vite.config.ts
├── gateway/                         # Proxy reverso e ponto único de entrada
│   ├── Dockerfile
│   ├── index.html
│   └── nginx.conf                   # Rotas do gateway (/, /api/, /transportadora/)
├── monitoramento/                   # Serviço de monitoramento (FastAPI)
│   ├── alembic/                     # Migrações do banco do monitoramento
│   │   ├── versions/                # Revisões de migração
│   │   ├── env.py
│   │   └── script.py.mako
│   ├── app/                         # Código da aplicação
│   │   ├── api/                     # Rotas (autenticação, encomendas, admin, webhooks, saúde)
│   │   ├── clients/                 # Cliente HTTP da transportadora
│   │   ├── core/                    # Configuração, banco, segurança, dependências, erros
│   │   ├── models/                  # Models SQLAlchemy
│   │   ├── repositories/            # Consultas SQLAlchemy (único lugar com SQL)
│   │   ├── schemas/                 # Schemas Pydantic de entrada e saída
│   │   ├── services/                # Regras de negócio e máquina de estados
│   │   ├── workers/                 # Rotina de registro pendente (tarefa asyncio)
│   │   ├── __init__.py
│   │   └── main.py                  # App FastAPI e lifespan (inicia a rotina de registro)
│   ├── tests/                       # Testes do monitoramento
│   │   ├── integration/             # Testes de integração (API + Postgres)
│   │   ├── unit/                    # Testes unitários (funções puras)
│   │   └── conftest.py
│   ├── alembic.ini
│   ├── Dockerfile
│   ├── pyproject.toml
│   └── uv.lock
├── transportadora/                  # Simulador de transportadora (FastAPI)
│   ├── alembic/                     # Migrações do banco da transportadora
│   │   ├── versions/                # Revisões de migração
│   │   ├── env.py
│   │   └── script.py.mako
│   ├── app/                         # Código da aplicação
│   │   ├── api/                     # Rotas (autenticação, remessas, logs, saúde)
│   │   ├── core/                    # Configuração, banco, segurança e HMAC
│   │   ├── models/                  # Models SQLAlchemy
│   │   ├── repositories/            # Consultas SQLAlchemy (único lugar com SQL)
│   │   ├── schemas/                 # Schemas Pydantic de entrada e saída
│   │   ├── services/                # Regras de negócio e máquina de estados
│   │   ├── static/                  # Tela do ADMIN (HTML + JS)
│   │   ├── workers/                 # Envio e despacho de webhooks (tarefa asyncio)
│   │   ├── __init__.py
│   │   └── main.py                  # App FastAPI, lifespan e arquivos estáticos
│   ├── tests/                       # Testes da transportadora
│   │   ├── integration/             # Testes de integração (API + Postgres)
│   │   ├── unit/                    # Testes unitários (funções puras)
│   │   └── conftest.py
│   ├── alembic.ini
│   ├── Dockerfile
│   ├── pyproject.toml
│   └── uv.lock
├── .env.example                     # Modelo de configuração (ADMIN obrigatório)
├── .gitignore
├── docker-compose.override.yml
├── docker-compose.yml               # Orquestração dos contêineres e volumes
└── README.md
```

## Tecnologias Utilizadas

### Linguagens

- **Python** (linguagem principal dos dois serviços).
- **TypeScript** (frontend React).
- **JavaScript** (tela estática da transportadora).
- **SQL** (modelagem e consultas, via SQLAlchemy).
- **YAML** (configuração do `docker-compose`).

### Frameworks e Bibliotecas

- **FastAPI** — API REST dos dois serviços.
- **Uvicorn** — servidor ASGI.
- **SQLAlchemy (asyncio)** — ORM e acesso assíncrono ao banco.
- **Alembic** — migrações do esquema.
- **Pydantic / pydantic-settings** — validação de dados e configuração.
- **httpx** — cliente HTTP assíncrono (chamadas entre serviços e envio de webhook).
- **PyJWT** — autenticação e autorização via JWT.
- **argon2-cffi** — hash de senha dos usuários.
- **React** — interface do usuário e do ADMIN.
- **Vite** — build do frontend.
- **React Router** — roteamento.
- **TanStack Query** — cache e polling de dados.
- **react-bootstrap / Bootstrap** — componentes e estilo.
- **axios** — cliente HTTP do frontend.

### Infraestrutura

- **PostgreSQL 16** — persistência (um banco por serviço).
- **nginx** — gateway e proxy reverso.
- **Docker** — containerização.
- **Docker Compose** — orquestração local.
- **uv** — gerenciador de pacotes Python.
- **Git & GitHub** — versionamento.

### Protocolos

- **HTTP/HTTPS** — API REST e webhooks.
- **TCP/IP** — transporte entre os serviços.
- **JWT (HS256)** — autenticação de usuários e do ADMIN.
- **HMAC-SHA256 + timestamp** — assinatura e verificação dos webhooks.

## Objetivos Acadêmicos

Este projeto está alinhado aos conteúdos da disciplina de Sistemas Distribuídos, permitindo a
aplicação prática dos seguintes conceitos:

- Comunicação assíncrona entre processos distribuídos (webhooks entre serviços).
- Arquitetura orientada a eventos, com fila persistida em banco e *transactional outbox*.
- Processamento concorrente e paralelo com corrotinas (`async def`, `asyncio.gather`, `Semaphore`).
- Tolerância a falhas: retry com backoff exponencial, registro pendente e idempotência.
- Consistência eventual entre serviços com bancos separados.
- Segurança em sistemas distribuídos: JWT, controle de acesso por papel, HMAC e proteção contra
  replay por timestamp.
- Separação de responsabilidades e baixo acoplamento (camadas e contrato entre serviços).

## Tutorial de Instalação

### Pré-requisitos

- **Git**
- **Docker**
- **Docker Compose** (plugin `docker compose`)

Certifique-se de que o Docker esteja em execução antes de continuar.

### Passo a Passo

No terminal, execute:

```bash
git clone https://github.com/gbfernandes21/hooklog.git
cd hooklog
cp .env.example .env
```

Edite o `.env` e preencha **obrigatoriamente** `ADMIN_EMAIL` e `ADMIN_SENHA` (e-mail válido e senha
com no mínimo 8 caracteres); sem eles, o sistema não sobe. Em seguida, suba os contêineres:

```bash
docker compose up --build
```

### Acessar a aplicação

Acesse no seu navegador:

http://localhost:8080

Documentação interativa (Swagger): http://localhost:8080/api/docs (Monitoramento) e
http://localhost:8080/transportadora/docs (Transportadora).

### Para encerrar

Vá ao terminal e pressione:

```text
CTRL + C
```

Para parar os contêineres sem apagar os dados:

```bash
docker compose down
```
