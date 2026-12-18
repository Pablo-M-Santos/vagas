import { describe, expect, it } from 'vitest';
import { classifyJob, cleanDescription, deriveCategory, deriveSeniority } from '../classification';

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
