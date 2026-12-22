import { describe, expect, it } from 'vitest';
import {
  classifyJob,
  cleanDescription,
  deriveCategory,
  deriveSeniority,
  isSyntheticDescription,
  parseDescriptionBlocks,
  stackLabel,
  visibleStackLabels,
} from '../classification';

describe('deriveSeniority', () => {
  it('lê o nível do título', () => {
    expect(deriveSeniority('Desenvolvedor Java Pleno')).toBe('PLENO');
    expect(deriveSeniority('Desenvolvedor Fullstack PL - Remoto')).toBe('PLENO');
    expect(deriveSeniority('Desenvolvedor Júnior')).toBe('JUNIOR');
    expect(deriveSeniority('Estágio em Desenvolvimento')).toBe('ESTAGIO');
    expect(deriveSeniority('Programa Trainee Tech')).toBe('TRAINEE');
  });

  it('pleno vence júnior, como no analyzer', () => {
    expect(deriveSeniority('Desenvolvedor Júnior/Pleno')).toBe('PLENO');
  });

  it('sem sinal confiável retorna null (sem inventar nível)', () => {
    expect(deriveSeniority('Desenvolvedor Full Stack Java e React')).toBeNull();
    expect(deriveSeniority('Mid Level Golang Developer')).toBe('PLENO');
  });
});

describe('deriveCategory / cleanDescription', () => {
  it('lê o prefixo gravado pelo scheduler', () => {
    expect(deriveCategory('[Categoria: BACKEND] Vaga Java')).toBe('BACKEND');
    expect(cleanDescription('[Categoria: BACKEND] Vaga Java')).toBe('Vaga Java');
  });

  it('cai para o título quando não há prefixo', () => {
    expect(deriveCategory('descrição', 'Desenvolvedor Frontend Pleno')).toBe('FRONTEND');
    expect(deriveCategory('descrição', 'Desenvolvedor Java Pleno')).toBeNull();
  });
});

describe('classifyJob', () => {
  it('coluna persistida manda sobre a derivação', () => {
    expect(
      classifyJob({
        title: 'Desenvolvedor Júnior',
        description: '[Categoria: FRONTEND] x',
        seniority: 'PLENO',
        category: 'BACKEND',
        workModel: 'REMOTO',
      }),
    ).toEqual({ seniority: 'PLENO', category: 'BACKEND', workModel: 'REMOTO' });
  });

  it('vaga antiga deriva do texto e é remota', () => {
    expect(
      classifyJob({
        title: 'Desenvolvedor Java Pleno',
        description: '[Categoria: BACKEND] x',
        seniority: null,
        category: null,
        workModel: null,
      }),
    ).toEqual({ seniority: 'PLENO', category: 'BACKEND', workModel: 'REMOTO' });
  });
});


describe('stackLabel / visibleStackLabels', () => {
  it('rotula stacks legíveis', () => {
    expect(stackLabel('java')).toBe('Java');
    expect(stackLabel('javascript')).toBe('JavaScript');
    expect(stackLabel('node.js')).toBe('Node.js');
    expect(stackLabel('c#')).toBe('C#');
    expect(stackLabel('.net')).toBe('.NET');
    expect(stackLabel('postgresql')).toBe('PostgreSQL');
    expect(stackLabel('react native')).toBe('React Native');
  });

  it('esconde Desenvolvimento e deduplica Node.js/nodejs', () => {
    expect(visibleStackLabels(['Desenvolvimento'])).toEqual([]);
    expect(visibleStackLabels(['java', 'spring', 'postgresql'])).toEqual([
      'Java',
      'Spring',
      'PostgreSQL',
    ]);
    expect(visibleStackLabels(['node.js', 'nodejs', 'react'])).toEqual([
      'Node.js',
      'React',
    ]);
  });
});

describe('cleanDescription', () => {
  it('remove HTML e decodifica entidades sem renderizar a fonte', () => {
    const cleaned = cleanDescription(
      '<p>Atuação com <strong>Java</strong> &amp; Spring.</p><ul><li>APIs REST</li><li>Testes&nbsp;unitários</li></ul>',
    );
    expect(cleaned).not.toContain('<');
    expect(cleaned).toContain('Java & Spring.');
    expect(cleaned).toContain('- APIs REST');
    expect(cleaned).toContain('- Testes unitários');
  });

  it('normaliza markdown de issue do GitHub', () => {
    const cleaned = cleanDescription(
      '## 🛠️ Stack Técnica\n\n**Linguagem:** Java\n- [ ] Spring Boot\n- PostgreSQL',
    );
    expect(cleaned).toContain('## 🛠️ Stack Técnica');
    expect(cleaned).toContain('Linguagem: Java');
    expect(cleaned).toContain('- Spring Boot');
    expect(cleaned).not.toContain('**');
  });

  it('descola frases e palavras grudadas na extração', () => {
    expect(cleanDescription('Especialista MobileAtuamos com Flutter.')).toContain(
      'Mobile Atuamos',
    );
    expect(cleanDescription('soluções tecnológicas.Nosso time cresce.')).toContain(
      'tecnológicas. Nosso',
    );
    expect(cleanDescription('Você VaiDesenvolver APIs;Executar testes.')).toContain(
      'Vai Desenvolver',
    );
    expect(cleanDescription('Você VaiDesenvolver APIs;Executar testes.')).toContain(
      '; Executar',
    );
  });

  it('não quebra marcas em camelCase nem URLs', () => {
    const cleaned = cleanDescription(
      'JavaScript e TypeScript no GitHub: https://example.com/VagaJava/Detalhes',
    );
    expect(cleaned).toContain('JavaScript');
    expect(cleaned).toContain('TypeScript');
    expect(cleaned).toContain('GitHub');
    expect(cleaned).toContain('https://example.com/VagaJava/Detalhes');
  });

  it('separa título de seção e bullets com asterisco (Gupy)', () => {
    const cleaned = cleanDescription(
      'Atuação no negócio.Responsabilidades: * Desenvolver APIs * Revisar código',
    );
    expect(cleaned).toContain('## Responsabilidades');
    expect(cleaned).toContain('- Desenvolver APIs');
    expect(cleaned).toContain('- Revisar código');
    expect(cleaned).not.toContain('*');
  });
});

describe('parseDescriptionBlocks', () => {
  it('estrutura títulos, parágrafos e listas', () => {
    const blocks = parseDescriptionBlocks(
      'Sobre a vaga:\nAtuação remota.\n\nRequisitos:\n- Java\n- Spring\n\nBenefícios:\n- Vale refeição',
    );
    expect(blocks).toEqual([
      { type: 'heading', text: 'Sobre a vaga' },
      { type: 'paragraph', text: 'Atuação remota.' },
      { type: 'heading', text: 'Requisitos' },
      { type: 'list', items: ['Java', 'Spring'] },
      { type: 'heading', text: 'Benefícios' },
      { type: 'list', items: ['Vale refeição'] },
    ]);
  });

  it('descrição vazia não gera blocos', () => {
    expect(parseDescriptionBlocks('')).toEqual([]);
    expect(parseDescriptionBlocks('[Categoria: GERAL]')).toEqual([]);
  });
});

describe('isSyntheticDescription', () => {
  it('detecta a descrição sintética do InHire', () => {
    expect(
      isSyntheticDescription(
        '[Categoria: BACKEND] Desenvolvedor Java Pleno — vaga pública da GX2 no InHire (Remote).',
        'Desenvolvedor Java Pleno',
        'GX2',
      ),
    ).toBe(true);
  });

  it('detecta o fallback título + empresa', () => {
    expect(
      isSyntheticDescription(
        'Desenvolvedor Java Pleno na empresa GX2',
        'Desenvolvedor Java Pleno',
        'GX2',
      ),
    ).toBe(true);
  });

  it('descrição real curta não é sintética', () => {
    expect(
      isSyntheticDescription(
        'Desenvolvedor Java Pleno na GX2 com experiência em Spring Boot, APIs REST e PostgreSQL.',
        'Desenvolvedor Java Pleno',
        'GX2',
      ),
    ).toBe(false);
  });
});
