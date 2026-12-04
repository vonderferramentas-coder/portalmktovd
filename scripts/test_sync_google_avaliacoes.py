#!/usr/bin/env python3
"""Verificação do coletor de avaliações com respostas falsas do Google (sem rede, sem Firebase): python scripts/test_sync_google_avaliacoes.py"""
import contextlib
import io
import json
import os
import sys
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
os.environ.update(GBP_CLIENT_ID='cid', GBP_CLIENT_SECRET='SEGREDO-DE-TESTE', GBP_REFRESH_TOKEN='REFRESH-DE-TESTE')
import sync_google_avaliacoes as coletor

coletor.time.sleep = lambda *_: None


def avaliacao(id_, estrelas, criada, atualizada=None, resposta=None, autor='Cliente Teste', anonimo=False):
    dados = {'reviewId': id_, 'starRating': estrelas, 'createTime': criada, 'updateTime': atualizada or criada,
             'reviewer': {'displayName': autor, 'isAnonymous': anonimo}, 'comment': 'texto ' + id_}
    if resposta:
        dados['reviewReply'] = {'comment': resposta, 'updateTime': atualizada or criada}
    return dados


# registro: forma compacta, anônimo some o nome, texto longo é cortado
rec = coletor.registro(avaliacao('a', 'FIVE', '2026-10-01T10:00:00Z', anonimo=True), '9')
assert rec['s'] == 5 and rec['n'] == '' and rec['l'] == '9' and rec['r'] == ''
assert len(coletor.registro({'reviewId': 'x', 'comment': 'a' * 5000}, '9')['t']) == 1500

# mesclar: agrupa por mês de criação e só marca como alterado o que mudou de fato
meses = {}
novos = {'a': coletor.registro(avaliacao('a', 'FIVE', '2026-10-01T10:00:00Z'), '9'),
         'b': coletor.registro(avaliacao('b', 'ONE', '2026-09-30T10:00:00Z'), '9')}
assert coletor.mesclar(meses, novos) == {'2026-10', '2026-09'}
assert coletor.mesclar(meses, novos) == set()  # repetir não altera nada
novos['a'] = coletor.registro(avaliacao('a', 'FIVE', '2026-10-01T10:00:00Z', '2026-10-05T10:00:00Z', 'Obrigado!'), '9')  # respondida depois
assert coletor.mesclar(meses, novos) == {'2026-10'}

# resumir: contagem por estrela, sem resposta e divergência com o total do Google
resumo = coletor.resumir([{'id': '9', 'title': 'Loja'}], meses, {'9': {'total': 3, 'media': 3.0}})[0]
assert resumo['coletadas'] == 2 and resumo['estrelas'] == [1, 0, 0, 0, 1] and resumo['semResposta'] == 1
assert resumo['googleTotal'] == 3 and resumo['ultima'] == '2026-10-01T10:00:00Z'

# fluxo completo em modo ensaio e modo incremental parando no corte, com o Google falso
paginas = {'': {'reviews': [avaliacao('n1', 'FOUR', '2026-10-20T10:00:00Z'), avaliacao('n2', 'TWO', '2026-10-10T10:00:00Z')], 'nextPageToken': 'p2', 'totalReviewCount': 4, 'averageRating': 3.5},
           'p2': {'reviews': [avaliacao('v1', 'FIVE', '2025-01-01T10:00:00Z'), avaliacao('v2', 'FIVE', '2024-01-01T10:00:00Z')], 'totalReviewCount': 4, 'averageRating': 3.5}}
pedidos = []


class Resposta:
    def __init__(self, corpo):
        self.corpo, self.status = json.dumps(corpo).encode(), 200

    def read(self):
        return self.corpo

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass


def google_falso(pedido, timeout=0):
    url = pedido.full_url
    pedidos.append(url)
    if 'oauth2' in url:
        return Resposta({'access_token': 'TOKEN-DE-ACESSO'})
    consulta = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    if 'mybusinessaccountmanagement' in url:
        return Resposta({'accounts': [{'name': 'accounts/1'}], 'nextPageToken': 'c2'} if 'pageToken' not in consulta else {'accounts': [{'name': 'accounts/2'}]})
    if 'businessinformation' in url:
        # como o Google: campo que não existe em Location no readMask responde HTTP 400
        assert set(consulta['readMask'][0].split(',')) <= {'name', 'title', 'storefrontAddress', 'categories', 'phoneNumbers', 'metadata'}, 'readMask com campo desconhecido'
        if 'accounts/2' in url:
            return Resposta({'locations': [{'name': 'locations/7', 'title': 'Loja da conta 2'}]})
        return Resposta({'locations': [{'name': 'locations/9', 'title': 'Loja', 'metadata': {'mapsUri': 'https://maps.google.com/?cid=123 '}, 'storefrontAddress': {'administrativeArea': 'sp ', 'locality': 'Campinas', 'sublocality': 'Centro', 'postalCode': '13010-000', 'addressLines': ['Rua Teste, 100', 'Sala 2']}, 'categories': {'primaryCategory': {'displayName': 'Loja de ferramentas'}}, 'phoneNumbers': {'primaryPhone': '(19) 3000-1000'}}], 'nextPageToken': 'f2'} if 'pageToken' not in consulta else {'locations': [{'name': 'locations/8', 'title': 'Loja B'}]})
    if '/locations/9/' not in url:  # só a ficha 9 tem avaliações no teste
        return Resposta({'totalReviewCount': 0})
    return Resposta(paginas[consulta.get('pageToken', [''])[0]])


urllib.request.urlopen = google_falso
saida = io.StringIO()
with contextlib.redirect_stdout(saida):
    coletor.main(['--ensaio'])
texto = saida.getvalue()
assert 'Fichas: 3' in texto  # 2 páginas de contas e 2 de fichas: nenhuma ficha fica de fora
assert 'Avaliações coletadas: 4 (Google informa 4)' in texto and 'Sem resposta: 4' in texto and 'Loja: 4 coletadas' in texto, texto
assert 'Cliente Teste' not in texto and 'accounts/1' not in texto and 'texto n1' not in texto  # o log é público

assert [coletor.texto_original(t) for t in ('Ótimo atendimento\n\n(Translated by Google)\nGreat service', '(Translated by Google) Great\n\n(Original)\nÓtimo', '(Traduzido pelo Google) Muito bom (Original) Very good', '(Translated by Google) Só tradução', 'Ótimo', None)] == ['Ótimo atendimento', 'Ótimo', 'Very good', 'Só tradução', 'Ótimo', '']  # o original vem antes ou depois do aviso
auth = {'Authorization': 'x'}
por_id = {f['id']: f for f in coletor.listar_fichas(auth)}
assert por_id['9']['uf'] == 'SP' and por_id['9']['cidade'] == 'Campinas' and por_id['8']['uf'] == ''  # UF vem do endereço; ficha sem endereço fica sem UF
assert por_id['9']['endereco'] == 'Rua Teste, 100, Sala 2, Centro, Campinas - SP, CEP 13010-000' and por_id['8']['endereco'] == ''
assert por_id['9']['mapsUri'] == 'https://maps.google.com/?cid=123' and por_id['8']['mapsUri'] == ''  # link da ficha no Google Maps (metadata.mapsUri); sem metadata fica vazio
assert por_id['9']['categoria'] == 'Loja de ferramentas' and por_id['9']['telefone'] == '(19) 3000-1000' and por_id['8']['categoria'] == '' and por_id['8']['telefone'] == ''
# UF por extenso vira sigla (cortar em 2 letras trocaria Paraná por PA e Santa Catarina por SA)
assert [coletor.uf_de(a) for a in ('Paraná', 'Estado de Santa Catarina', 'rs', 'Pará', 'Bahia', 'Atlântida', '')] == ['PR', 'SC', 'RS', 'PA', 'BA', '', '']
assert [coletor.uf_de(a) for a in ('Paraná - PR', 'PR.', 'State of Paraná', 'Mato Grosso do Sul', 'Mato Grosso')] == ['PR', 'PR', 'PR', 'MS', 'MT']
assert coletor.endereco_de({'storefrontAddress': {'addressLines': ['Av. X, 100 - Centro'], 'sublocality': 'Centro', 'locality': 'Curitiba', 'administrativeArea': 'PR'}})['endereco'] == 'Av. X, 100 - Centro, Curitiba - PR'  # bairro não repete
assert 'Sé' in coletor.endereco_de({'storefrontAddress': {'addressLines': ['Rua Sérgio Cardoso, 100'], 'sublocality': 'Sé'}})['endereco']  # bairro curto não some por estar dentro de outra palavra
assert coletor.resumir([por_id['9']], {}, {})[0]['endereco'] == por_id['9']['endereco']  # o resumo leva o endereço
ficha = {'conta': 'accounts/1', 'id': '9', 'title': 'Loja'}
pedidos.clear()
lidos, _ = coletor.ler_ficha(auth, ficha, coletor.quando('2026-10-01T00:00:00Z'))  # a 1ª página ainda termina depois do corte: pede a 2ª
assert set(lidos) == {'n1', 'n2', 'v1', 'v2'} and len(pedidos) == 2
pedidos.clear()
lidos, _ = coletor.ler_ficha(auth, ficha, coletor.quando('2026-10-15T00:00:00Z'))  # a 1ª página já termina antes do corte: não pede a 2ª
assert set(lidos) == {'n1', 'n2'} and len(pedidos) == 1

# hora do Google com 9 casas decimais e avaliação sem nota conhecida
assert coletor.quando('2026-10-28T14:45:57.123456789Z') == coletor.quando('2026-10-28T14:45:57.123456Z')
sem_nota = {'2026-10': {'x': coletor.registro({'reviewId': 'x', 'starRating': 'STAR_RATING_UNSPECIFIED', 'createTime': '2026-10-01T00:00:00Z'}, '9')}}
assert coletor.resumir([{'id': '9', 'title': 'Loja'}], sem_nota, {})[0]['coletadas'] == 1

# repetição: 503 duas vezes e depois sucesso; falha de rede; e desistência quando o erro persiste (1 tentativa + 3 repetições)
esperas = []
coletor.time.sleep = esperas.append
sequencia = [503, 503, 200]


def instavel(pedido, timeout=0):
    status = sequencia.pop(0)
    if status == 200:
        return Resposta({'ok': True})
    raise urllib.error.HTTPError(pedido.full_url, status, 'x', {}, io.BytesIO(b'{"error":{"message":"indisponivel"}}'))


urllib.request.urlopen = instavel
assert coletor.http('https://exemplo/x') == (200, {'ok': True}) and esperas == [10, 30]
esperas.clear()


def sem_rede(pedido, timeout=0):
    raise urllib.error.URLError('sem rede')


urllib.request.urlopen = sem_rede
status, corpo = coletor.http('https://exemplo/x')
assert status == 0 and 'falha de rede' in corpo['error']['message'] and esperas == [10, 30, 60]
esperas.clear()
sequencia[:] = [404]
urllib.request.urlopen = instavel
assert coletor.http('https://exemplo/x')[0] == 404 and esperas == []  # erro do cliente não é repetido
sequencia[:] = [501]
assert coletor.http('https://exemplo/x')[0] == 501 and esperas == []  # 5xx permanente (não é instabilidade) também não
sequencia[:] = [429, 503, 503, 503]
status, corpo = coletor.http('https://exemplo/x')
assert status == 503 and corpo['error']['message'] == 'indisponivel' and esperas == [10, 30, 60]  # persistindo, desiste e devolve o último erro

# mensagens de erro nunca levam segredo nem ID de conta/ficha
assert coletor.mascarar('falhou accounts/123/locations/456 com SEGREDO-DE-TESTE') == 'falhou accounts/***/locations/*** com ***'

print('ok: coletor de avaliações verificado')
