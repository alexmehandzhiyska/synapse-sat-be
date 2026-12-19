import 'reflect-metadata';

import * as bcrypt from 'bcrypt';
import { execFileSync } from 'child_process';
import * as path from 'path';
import { EntityManager } from 'typeorm';

import dataSource from '../config/typeorm.config';
import { User, UserRole } from '../modules/auth/entities/user.entity';
import { Flashcard } from '../modules/flashcards/entities/flashcard.entity';
import { Lesson } from '../modules/lessons/entities/lesson.entity';
import { LessonProgress } from '../modules/lessons/entities/lesson-progress.entity';
import { NotebookEntry } from '../modules/notebook/entities/notebook-entry.entity';
import { AnswerChoice } from '../modules/practice-test/entities/answer-choice.entity';
import { Module } from '../modules/practice-test/entities/module.entity';
import { PracticeTest } from '../modules/practice-test/entities/practice-test.entity';
import { Question } from '../modules/practice-test/entities/question.entity';
import { Section as SectionEntity } from '../modules/practice-test/entities/section.entity';
import { Difficulty, Domain, ModuleVariant, Section, TestType } from '../modules/practice-test/enums/practice-test.enums';
import { getSectionForDomain } from '../modules/practice-test/utils/domain-section';
import { SAT_TEST_DATES } from '../modules/study-plan/constants/study-plan.constants';
import { StudyPlan } from '../modules/study-plan/entities/study-plan.entity';
import { TestAttempt } from '../modules/test-attempt/entities/test-attempt.entity';
import { UserAnswer } from '../modules/test-attempt/entities/user-answer.entity';

/*
 * Demo data for rehearsing the thesis demo. Run it against a LOCAL database only.
 *
 *   npm run seed:demo / npm run reseed:demo
 *       1. empties EVERY table (users, tests, attempts, lessons, plans, notes, flashcards...)
 *       2. seeds the diagnostic and practice test with their own seeders
 *       3. adds the demo accounts, history, lessons and check-in tests
 *   npm run reset:demo
 *       step 1 only: an empty database
 *
 * Optional .env overrides:
 *   DEMO_PASSWORD          password for every demo account (default asdasdasd1!)
 *   DEMO_STUDENT_EMAIL     returning student's email (default pen4o@example.com)
 */

const args = process.argv.slice(2);
const isReset = args.includes('--reset');
const allowRemote = args.includes('--allow-remote');

const PASSWORD = process.env.DEMO_PASSWORD || 'asdasdasd1!';
const DAY_MS = 24 * 60 * 60 * 1000;
const ROUTE_THRESHOLD = 0.6; // same rule the API uses to pick the module 2 version

// Fixed ids, so reset removes exactly what the seed added
const demoId = (group: number, index: number) => `dea0${String(group).padStart(4, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`;
const ADMIN_ID = demoId(1, 1);
const TEACHER_ID = demoId(1, 2);
const STUDENT_ID = demoId(1, 3);
const PEER_IDS = Array.from({ length: 8 }, (_, i) => demoId(1, 10 + i));
const DOMAINS = Object.values(Domain);
const LESSON_IDS = new Map(DOMAINS.map((domain, i) => [domain, demoId(2, i + 1)]));
const CHECK_IN_IDS = new Map(DOMAINS.map((domain, i) => [domain, demoId(3, i + 1)]));
const BASE_PRACTICE_TITLE = 'Practice Test 1';

const ACCOUNTS = [
    { id: ADMIN_ID, firstName: 'Alex', lastName: 'Mehandzhiyska', email: 'alex_mehandzhiyska@protonmail.com', role: UserRole.ADMIN },
    { id: TEACHER_ID, firstName: 'Petkancho', lastName: 'Marinov', email: 'petkan4o@example.com', role: UserRole.TEACHER },
    { id: STUDENT_ID, firstName: 'Pencho', lastName: 'Minchov', email: process.env.DEMO_STUDENT_EMAIL || 'pen4o@example.com', role: UserRole.STUDENT },
    ...[
        ['Mariika', 'Stoyanova', 'mariika@example.com'],
        ['Penka', 'Dimitrova', 'penka@example.com'],
        ['Ivancho', 'Georgiev', 'ivan4o@example.com'],
        ['Gancho', 'Kolev', 'gan4o@example.com'],
        ['Stoyanka', 'Petrova', 'stoyanka@example.com'],
        ['Dragancho', 'Nikolov', 'dragan4o@example.com'],
        ['Kircho', 'Todorov', 'kir4o@example.com'],
        ['Tsvetanka', 'Ilieva', 'tsvetanka@example.com'],
    ].map(([firstName, lastName, email], i) => ({ id: PEER_IDS[i], firstName, lastName, email, role: UserRole.STUDENT })),
];

// Verified YouTube lessons (Fiveable / Tutorllini), one short unit per domain so check-ins unlock quickly
const LESSONS: Record<Domain, { title: string; videoUrl: string }> = {
    [Domain.INFORMATION_AND_IDEAS]: { title: 'Reading passages: central ideas and evidence', videoUrl: 'https://www.youtube.com/watch?v=kJJ_f63UNK4' },
    [Domain.CRAFT_AND_STRUCTURE]: { title: 'Words in context and text structure', videoUrl: 'https://www.youtube.com/watch?v=kJJ_f63UNK4' },
    [Domain.EXPRESSION_OF_IDEAS]: { title: 'Transitions and rhetorical synthesis', videoUrl: 'https://www.youtube.com/watch?v=1XQ3ukt-hOI' },
    [Domain.STANDARD_ENGLISH_CONVENTIONS]: { title: 'Grammar essentials: boundaries and agreement', videoUrl: 'https://www.youtube.com/watch?v=1XQ3ukt-hOI' },
    [Domain.ALGEBRA]: { title: 'Linear equations and systems', videoUrl: 'https://www.youtube.com/watch?v=TGyCr-TOJVc' },
    [Domain.ADVANCED_MATH]: { title: 'Quadratics and nonlinear functions', videoUrl: 'https://www.youtube.com/watch?v=UapG82wxmuM' },
    [Domain.PROBLEM_SOLVING_AND_DATA_ANALYSIS]: { title: 'Ratios, percentages and data', videoUrl: 'https://www.youtube.com/watch?v=TGyCr-TOJVc' },
    [Domain.GEOMETRY_AND_TRIGONOMETRY]: { title: 'Angles, triangles and circles', videoUrl: 'https://www.youtube.com/watch?v=gYmNBm4wDD0' },
};

// [prompt, passage, difficulty, choices (first is correct)]
type CheckInQuestion = [string, string | null, Difficulty, [string, string, string, string]];
const CHECK_IN_QUESTIONS: Record<Domain, CheckInQuestion[]> = {
    [Domain.INFORMATION_AND_IDEAS]: [
        [
            'Which choice best states the main idea of the text?',
            'Honeybees perform a "waggle dance" to tell hive mates where food is. The angle of the dance shows direction relative to the sun, and its length shows distance.',
            Difficulty.EASY,
            ['Bees use a dance to share where food is located.', 'Bees dance only when the sun is visible.', 'Longer dances mean more food is available.', 'Bees cannot find food without the sun.'],
        ],
        [
            'Which finding would most directly support the researchers’ claim?',
            'Researchers claim that city parks lower nearby air temperatures in summer.',
            Difficulty.MEDIUM,
            ['Streets next to parks were cooler than streets farther away.', 'Parks attract more visitors in summer.', 'Most cities plan to build new parks.', 'Trees in parks grow faster than street trees.'],
        ],
        [
            'Based on the text, what can most reasonably be inferred?',
            'The museum extended its opening hours, and evening visits rose sharply, while daytime visits stayed the same.',
            Difficulty.HARD,
            ['Many visitors preferred coming in the evening.', 'Daytime visitors moved to evenings.', 'The museum lowered its ticket prices.', 'Fewer people visited in total.'],
        ],
    ],
    [Domain.CRAFT_AND_STRUCTURE]: [
        ['As used in the text, what does "novel" most nearly mean?', 'The engineers proposed a novel approach that no other team had tried.', Difficulty.EASY, ['new', 'long', 'fictional', 'popular']],
        [
            'Which choice best describes the function of the second sentence?',
            'Octopuses can change color in milliseconds. This ability lets them hide from predators against almost any background.',
            Difficulty.MEDIUM,
            ['It explains a benefit of the ability described in the first sentence.', 'It questions the claim made in the first sentence.', 'It introduces an unrelated fact.', 'It summarizes a study about predators.'],
        ],
        [
            'Which choice best describes the overall structure of the text?',
            'Early scientists believed the continents never moved. Wegener proposed continental drift, but lacked a mechanism. Decades later, plate tectonics explained how the continents move.',
            Difficulty.HARD,
            ['It traces how an idea developed and was later supported.', 'It compares two equally accepted theories.', 'It argues that Wegener was wrong.', 'It lists unrelated discoveries.'],
        ],
    ],
    [Domain.EXPRESSION_OF_IDEAS]: [
        ['Which choice completes the text with the most logical transition?', 'The trail is steep and rocky. ______, most hikers reach the summit in under two hours.', Difficulty.EASY, ['Nevertheless', 'Therefore', 'Similarly', 'For example']],
        ['Which choice completes the text with the most logical transition?', 'The city added protected bike lanes. ______, the number of cyclists doubled within a year.', Difficulty.MEDIUM, ['As a result', 'However', 'In contrast', 'Even so']],
        [
            'The student wants to emphasize a difference between the two species. Which choice best accomplishes this goal?',
            'Notes: Species A lives in deserts. Species B lives in rainforests. Both are lizards.',
            Difficulty.HARD,
            ['While Species A lives in deserts, Species B lives in rainforests.', 'Species A and Species B are both lizards.', 'Species B is a lizard.', 'Many lizards live in different habitats.'],
        ],
    ],
    [Domain.STANDARD_ENGLISH_CONVENTIONS]: [
        ['Which choice conforms to the conventions of Standard English?', 'The team of researchers ______ its findings next week.', Difficulty.EASY, ['will publish', 'publish', 'are publishing', 'have published']],
        ['Which choice conforms to the conventions of Standard English?', 'The library opened in 1920 ______ it has been renovated twice since then.', Difficulty.MEDIUM, ['1920, and', '1920 and,', '1920', '1920,']],
        ['Which choice conforms to the conventions of Standard English?', 'Each of the paintings ______ a different season.', Difficulty.HARD, ['shows', 'show', 'are showing', 'have shown']],
    ],
    [Domain.ALGEBRA]: [
        ['If 3x + 5 = 20, what is the value of x?', null, Difficulty.EASY, ['5', '15', '25/3', '3']],
        ['Which point lies on the line y = 2x − 3?', null, Difficulty.MEDIUM, ['(2, 1)', '(1, 2)', '(0, 3)', '(3, 2)']],
        ['If x + y = 10 and x − y = 4, what is the value of x?', null, Difficulty.HARD, ['7', '3', '6', '14']],
    ],
    [Domain.ADVANCED_MATH]: [
        ['What are the solutions of x² − 5x + 6 = 0?', null, Difficulty.EASY, ['2 and 3', '−2 and −3', '1 and 6', '−1 and 6']],
        ['If f(x) = x² + 1, what is f(3)?', null, Difficulty.MEDIUM, ['10', '9', '7', '6']],
        ['Which expression is equivalent to (x + 2)²?', null, Difficulty.HARD, ['x² + 4x + 4', 'x² + 4', 'x² + 2x + 4', '2x + 4']],
    ],
    [Domain.PROBLEM_SOLVING_AND_DATA_ANALYSIS]: [
        ['What is 20% of 150?', null, Difficulty.EASY, ['30', '20', '15', '75']],
        ['A car travels 180 miles in 3 hours at a constant speed. How many miles does it travel in 5 hours?', null, Difficulty.MEDIUM, ['300', '250', '360', '540']],
        ['The mean of 4, 8 and x is 7. What is the value of x?', null, Difficulty.HARD, ['9', '7', '8', '21']],
    ],
    [Domain.GEOMETRY_AND_TRIGONOMETRY]: [
        ['Two angles of a triangle measure 50° and 60°. What is the measure of the third angle?', null, Difficulty.EASY, ['70°', '80°', '90°', '110°']],
        ['A circle has a radius of 3. What is its area?', null, Difficulty.MEDIUM, ['9π', '6π', '3π', '12π']],
        ['A right triangle has legs of length 6 and 8. What is the length of the hypotenuse?', null, Difficulty.HARD, ['10', '14', '12', '48']],
    ],
};

// Returning student's diagnostic: Algebra weakest, so it is the first unit (already completed)
const DIAGNOSTIC_ACCURACY: Record<Domain, number> = {
    [Domain.INFORMATION_AND_IDEAS]: 0.75,
    [Domain.CRAFT_AND_STRUCTURE]: 0.6,
    [Domain.EXPRESSION_OF_IDEAS]: 0.9,
    [Domain.STANDARD_ENGLISH_CONVENTIONS]: 0.7,
    [Domain.ALGEBRA]: 0.1,
    [Domain.ADVANCED_MATH]: 0.5,
    [Domain.PROBLEM_SOLVING_AND_DATA_ANALYSIS]: 0.6,
    [Domain.GEOMETRY_AND_TRIGONOMETRY]: 0.67,
};

// Pencho's latest (1330) practice test: strong and weak domains for a distinct radar chart
const LATEST_TEST_ACCURACY: Record<Domain, number> = {
    [Domain.INFORMATION_AND_IDEAS]: 0.95,
    [Domain.CRAFT_AND_STRUCTURE]: 0.55,
    [Domain.EXPRESSION_OF_IDEAS]: 1,
    [Domain.STANDARD_ENGLISH_CONVENTIONS]: 0.7,
    [Domain.ALGEBRA]: 1,
    [Domain.ADVANCED_MATH]: 0.65,
    [Domain.PROBLEM_SOLVING_AND_DATA_ANALYSIS]: 0.95,
    [Domain.GEOMETRY_AND_TRIGONOMETRY]: 0.45,
};

// Peer accuracies at the quantiles of a normal curve (mean 0.55, sd 0.15)
const PEER_Z = [-1.73, -1.42, -1.2, -1.02, -0.87, -0.74, -0.61, -0.49, -0.38, -0.27, -0.16, -0.05, 0.05, 0.16, 0.27, 0.38, 0.49, 0.61, 0.74, 0.87, 1.02, 1.2, 1.42, 1.73];
const PEER_SEED = 370;
const DIAGNOSTIC_PEER_SEED = 660;
const PEER_ACCURACY = PEER_Z.map((z) => Math.min(0.97, Math.max(0.1, 0.55 + 0.15 * z)));
// Two weaker diagnostic results, so a new student who answers only a few questions isn't at the 0th percentile
const DIAGNOSTIC_PEER_ACCURACY = PEER_ACCURACY.map((level, i) => [0.12, 0.2][i] ?? level);

const FLASHCARDS: { word: string; definition: string; context: string; dueInDays: number; intervalDays: number }[] = [
    { word: 'ubiquitous', definition: 'Present or found everywhere.', context: 'Smartphones have become ubiquitous in modern classrooms.', dueInDays: -1, intervalDays: 3 },
    { word: 'corroborate', definition: 'To confirm or give support to a statement or theory.', context: 'Later experiments corroborated the original findings.', dueInDays: 0, intervalDays: 0 },
    { word: 'mitigate', definition: 'To make something less severe or harmful.', context: 'City parks can mitigate the effects of summer heat.', dueInDays: 0, intervalDays: 0 },
    { word: 'tenuous', definition: 'Very weak or slight.', context: 'The link between the two events was tenuous at best.', dueInDays: 3, intervalDays: 6 },
    { word: 'pragmatic', definition: 'Dealing with things sensibly and realistically.', context: 'The committee chose a pragmatic solution over an ideal one.', dueInDays: 5, intervalDays: 6 },
    { word: 'ameliorate', definition: 'To make something bad or unsatisfactory better.', context: 'New policies aimed to ameliorate traffic congestion.', dueInDays: 10, intervalDays: 12 },
];

const NOTEBOOK_REFLECTIONS = [
    { what: 'Picked an answer that repeated words from the passage instead of matching its main idea.', why: 'I skimmed and matched keywords rather than reading the whole text.', how: 'Summarize the text in my own words before looking at the choices.' },
    {
        what: 'Chose a verb that did not agree with its subject.',
        why: 'I matched the verb to the noun right before the blank instead of the real subject.',
        how: 'Find the subject first and ignore the phrase between it and the verb.',
    },
    { what: 'Made an arithmetic slip while isolating the variable.', why: 'I rushed and did the steps in my head.', how: 'Write each step and plug my answer back into the equation to check it.' },
];

// ---------- helpers ----------

type LoadedQuestion = Question & { answerChoices: AnswerChoice[] };
type LoadedModule = Module & { questions: LoadedQuestion[] };
type AttemptPlan = { routes: Partial<Record<Section, ModuleVariant>>; answers: { question: LoadedQuestion; choiceId: string | null }[] };

// Small deterministic random generator, so every reseed produces the same history
function makeRandom(seed: number) {
    let state = seed;
    return () => {
        state = (state * 1664525 + 1013904223) % 4294967296;
        return state / 4294967296;
    };
}

const daysAgo = (days: number, hour = 17) => {
    const date = new Date(Date.now() - days * DAY_MS);
    date.setHours(hour, 0, 0, 0);
    return date;
};
const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const correctChoice = (question: LoadedQuestion) => question.answerChoices.find((choice) => choice.isCorrect)!;
const wrongChoice = (question: LoadedQuestion, random: () => number) => {
    const wrong = question.answerChoices.filter((choice) => !choice.isCorrect);
    return wrong[Math.floor(random() * wrong.length)];
};

async function loadTest(manager: EntityManager, where: object): Promise<PracticeTest | null> {
    return manager.findOne(PracticeTest, {
        where,
        relations: { sections: { modules: { questions: { answerChoices: true } } } },
        order: { createdAt: 'ASC' },
    });
}

function modulesOf(test: PracticeTest, section: Section): { first: LoadedModule; easy: LoadedModule; hard: LoadedModule } {
    const modules = test.sections.find((s) => s.name === section)!.modules as LoadedModule[];
    return {
        first: modules.find((m) => m.position === 1)!,
        easy: modules.find((m) => m.position === 2 && m.variant === ModuleVariant.EASY)!,
        hard: modules.find((m) => m.position === 2 && m.variant === ModuleVariant.HARD)!,
    };
}

// Answer a full adaptive test: module 1 decides the module 2 version, exactly like the API
// exact: each domain gets precisely its accuracy share right in every module (used for the diagnostic,
// so the course order is predictable); otherwise each answer is a weighted coin flip
function planAdaptiveAttempt(test: PracticeTest, accuracyFor: (question: LoadedQuestion) => number, random: () => number, skipRate = 0.03, exact = false): AttemptPlan {
    const plan: AttemptPlan = { routes: {}, answers: [] };
    const answerModule = (module: LoadedModule) => {
        let correct = 0;
        const questions = [...module.questions].sort((a, b) => a.position - b.position);
        const exactlyCorrect = new Set<string>();
        for (const domain of new Set(questions.map((q) => q.domain))) {
            const inDomain = questions.filter((q) => q.domain === domain);
            inDomain.slice(0, Math.round(inDomain.length * accuracyFor(inDomain[0]))).forEach((q) => exactlyCorrect.add(q.id));
        }
        for (const question of questions) {
            if (random() < skipRate) {
                continue;
            }
            const isCorrect = exact ? exactlyCorrect.has(question.id) : random() < accuracyFor(question);
            correct += isCorrect ? 1 : 0;
            plan.answers.push({ question, choiceId: isCorrect ? correctChoice(question).id : wrongChoice(question, random).id });
        }
        return correct;
    };

    for (const section of [Section.READING_WRITING, Section.MATH]) {
        const { first, easy, hard } = modulesOf(test, section);
        const correct = answerModule(first);
        const route = correct >= first.questions.length * ROUTE_THRESHOLD ? ModuleVariant.HARD : ModuleVariant.EASY;
        plan.routes[section] = route;
        answerModule(route === ModuleVariant.HARD ? hard : easy);
    }

    return plan;
}

async function saveAttempt(manager: EntityManager, userId: string, testId: string, plan: AttemptPlan, startedAt: Date, options: { completed: boolean; currentModuleIndex?: number; secondsRemaining?: number | null } = { completed: true }): Promise<TestAttempt> {
    const durationMs = Math.max(plan.answers.length, 1) * 70 * 1000;
    const attempt = await manager.save(
        manager.create(TestAttempt, {
            userId,
            testId,
            startedAt,
            completedAt: options.completed ? new Date(startedAt.getTime() + durationMs) : null,
            currentModuleIndex: options.currentModuleIndex ?? (options.completed ? 3 : 0),
            moduleSecondsRemaining: options.secondsRemaining ?? null,
            moduleRoutes: plan.routes,
        }),
    );

    if (plan.answers.length) {
        await manager.save(
            plan.answers.map(({ question, choiceId }, i) =>
                manager.create(UserAnswer, {
                    testAttemptId: attempt.id,
                    questionId: question.id,
                    selectedChoiceId: choiceId,
                    answeredAt: new Date(startedAt.getTime() + (i + 1) * 70 * 1000),
                }),
            ),
        );
    }

    return attempt;
}

// ---------- reset ----------

async function wipeDatabase(): Promise<void> {
    // Empty every application table (the migrations record stays, so the schema is untouched)
    const tables = dataSource.entityMetadatas.map((entity) => `"${entity.tableName}"`).join(', ');
    await dataSource.query(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
    console.log(`Emptied ${dataSource.entityMetadatas.length} tables.`);
}

// ---------- seed ----------

async function seed(manager: EntityManager): Promise<void> {
    const diagnostic = await loadTest(manager, { type: TestType.DIAGNOSTIC });
    const practiceTest = (await loadTest(manager, { title: BASE_PRACTICE_TITLE })) ?? (await loadTest(manager, { type: TestType.STANDARD }));
    if (!diagnostic || !practiceTest) {
        throw new Error('The diagnostic or practice test is missing after reseeding them.');
    }

    // 1. Accounts (the admin is created first: its timestamp marks when the demo was seeded)
    const passwordHash = await bcrypt.hash(PASSWORD, 10);
    for (const account of ACCOUNTS) {
        await manager.save(manager.create(User, { ...account, passwordHash, country: 'Bulgaria', city: 'Blagoevgrad', school: 'American College of Sofia', isActive: true }));
    }

    // 2. One lesson per domain, appended after any lessons that already exist
    for (const domain of DOMAINS) {
        const highest = await manager.maximum(Lesson, 'position', { domain });
        await manager.save(manager.create(Lesson, { id: LESSON_IDS.get(domain), domain, position: (highest ?? 0) + 1, ...LESSONS[domain] }));
    }

    // 3. One check-in test per domain
    const checkInByDomain = new Map<Domain, PracticeTest>();
    const skippedCheckIns: Domain[] = [];
    for (const domain of DOMAINS) {
        const existing = await loadTest(manager, { type: TestType.CHECK_IN, domain });
        if (existing) {
            checkInByDomain.set(domain, existing);
            skippedCheckIns.push(domain);
            continue;
        }
        const section = getSectionForDomain(domain);
        await manager.save(manager.create(PracticeTest, { id: CHECK_IN_IDS.get(domain), title: `${LESSONS[domain].title} — check-in`, type: TestType.CHECK_IN, domain }));
        const sectionEntity = await manager.save(manager.create(SectionEntity, { testId: CHECK_IN_IDS.get(domain), name: section, directions: 'Answer each question. This check-in is untimed.' }));
        const module = await manager.save(manager.create(Module, { sectionId: sectionEntity.id, position: 1, variant: null }));
        for (const [index, [prompt, passage, difficulty, choices]] of CHECK_IN_QUESTIONS[domain].entries()) {
            const question = await manager.save(manager.create(Question, { moduleId: module.id, section, domain, passage, prompt, difficulty, position: index + 1 }));
            await manager.save(choices.map((content, i) => manager.create(AnswerChoice, { questionId: question.id, label: 'ABCD'[i], content, isCorrect: i === 0 })));
        }
        checkInByDomain.set(domain, (await loadTest(manager, { id: CHECK_IN_IDS.get(domain) }))!);
    }

    // 4. Returning student: diagnostic four weeks ago
    const diagnosticPlan = planAdaptiveAttempt(diagnostic, (q) => DIAGNOSTIC_ACCURACY[q.domain], makeRandom(11), 0, true);
    await saveAttempt(manager, STUDENT_ID, diagnostic.id, diagnosticPlan, daysAgo(28));

    // 5. Study plan: goal 1400, the first official date at least two months away
    const testDate = SAT_TEST_DATES.find((date) => new Date(date).getTime() - Date.now() >= 60 * DAY_MS) ?? SAT_TEST_DATES[SAT_TEST_DATES.length - 1];
    await manager.save(manager.create(StudyPlan, { userId: STUDENT_ID, goalScore: 1400, testDate, prepStartDate: isoDate(daysAgo(27)) }));

    // 6. Three full practice tests, improving over time (so the score trend rises)
    const practiceRuns = [
        { days: 21, rw: 0.64, math: 0.56 },
        { days: 12, rw: 0.72, math: 0.64 },
    ];
    for (const [i, run] of practiceRuns.entries()) {
        const plan = planAdaptiveAttempt(practiceTest, (q) => (q.section === Section.READING_WRITING ? run.rw : run.math), makeRandom(100 + i));
        await saveAttempt(manager, STUDENT_ID, practiceTest.id, plan, daysAgo(run.days));
    }
    // Latest test: clear strengths and weaknesses per domain, so the skills radar has a distinct shape
    const latestPlan: AttemptPlan | null = planAdaptiveAttempt(practiceTest, (q) => LATEST_TEST_ACCURACY[q.domain], makeRandom(103), 0, true);
    await saveAttempt(manager, STUDENT_ID, practiceTest.id, latestPlan, daysAgo(4));

    // 7. Algebra unit finished: lesson watched and check-in done (2 of 3 correct)
    // every Algebra lesson, including any of your own, so the unit shows as complete
    for (const lesson of await manager.find(Lesson, { where: { domain: Domain.ALGEBRA } })) {
        await manager.save(manager.create(LessonProgress, { userId: STUDENT_ID, lessonId: lesson.id, watchedAt: daysAgo(9) }));
    }
    const algebraCheckIn = checkInByDomain.get(Domain.ALGEBRA)!;
    const checkInQuestions = (algebraCheckIn.sections[0].modules[0] as LoadedModule).questions.sort((a, b) => a.position - b.position);
    await saveAttempt(manager, STUDENT_ID, algebraCheckIn.id, { routes: {}, answers: checkInQuestions.map((q, i) => ({ question: q, choiceId: i === checkInQuestions.length - 1 ? wrongChoice(q, makeRandom(5)).id : correctChoice(q).id })) }, daysAgo(8), { completed: true, currentModuleIndex: 0 });

    // 8. A practice test left in progress: Math module 1 with 5:10 left, so the 5-minute warning shows after 10 seconds
    const inProgress = planAdaptiveAttempt(practiceTest, (q) => (q.section === Section.READING_WRITING ? 0.8 : 0.7), makeRandom(200));
    const mathFirst = modulesOf(practiceTest, Section.MATH).first.questions.map((q) => q.id);
    const rwRoute = inProgress.routes[Section.READING_WRITING]!;
    const answeredMath = inProgress.answers.filter((a) => mathFirst.includes(a.question.id)).slice(0, 8);
    await saveAttempt(manager, STUDENT_ID, practiceTest.id, { routes: { [Section.READING_WRITING]: rwRoute }, answers: [...inProgress.answers.filter((a) => a.question.section === Section.READING_WRITING), ...answeredMath] }, daysAgo(0, 9), {
        completed: false,
        currentModuleIndex: 2,
        secondsRemaining: 310,
    });

    // 9. Kolb's Notebook: reflections on three questions missed in the latest practice test
    const missed = latestPlan!.answers.filter((a) => a.choiceId !== correctChoice(a.question).id);
    const notebookPicks = [
        missed.find((a) => a.question.domain === Domain.INFORMATION_AND_IDEAS || a.question.domain === Domain.CRAFT_AND_STRUCTURE),
        missed.find((a) => a.question.domain === Domain.EXPRESSION_OF_IDEAS || a.question.domain === Domain.STANDARD_ENGLISH_CONVENTIONS),
        missed.find((a) => a.question.section === Section.MATH),
    ].filter((pick): pick is AttemptPlan['answers'][number] => pick != null);
    for (const [i, pick] of notebookPicks.entries()) {
        await manager.save(manager.create(NotebookEntry, { userId: STUDENT_ID, questionId: pick.question.id, ...NOTEBOOK_REFLECTIONS[i] }));
    }

    // 10. Flashcards: three due now, three scheduled for later
    for (const card of FLASHCARDS) {
        const dueAt = card.dueInDays <= 0 ? new Date(Date.now() - (1 - card.dueInDays) * 60 * 60 * 1000) : new Date(Date.now() + card.dueInDays * DAY_MS);
        await manager.save(manager.create(Flashcard, { userId: STUDENT_ID, word: card.word, definition: card.definition, context: card.context, intervalDays: card.intervalDays, dueAt }));
    }

    // 11. Peers: one completed practice test each, so the score distribution and percentile look real
    // 24 attempts (3 per peer) with accuracies spread like a normal curve, so the score distribution looks like a bell
    for (const [i, level] of PEER_ACCURACY.entries()) {
        await saveAttempt(
            manager,
            PEER_IDS[i % PEER_IDS.length],
            practiceTest.id,
            planAdaptiveAttempt(practiceTest, () => level, makeRandom(PEER_SEED + i)),
            daysAgo(26 - i),
        );
    }

    // 12. Every check-in taken 24 times by the peers (3 each), so check-in reports show a fuller distribution:
    //     200 x3, 400 x6, 600 x9, 800 x6
    const checkInCorrect = [...Array(3).fill(0), ...Array(6).fill(1), ...Array(9).fill(2), ...Array(6).fill(3)];
    for (const [d, checkIn] of [...checkInByDomain.values()].entries()) {
        const questions = (checkIn.sections[0].modules[0] as LoadedModule).questions.sort((a, b) => a.position - b.position);
        for (const [i, correct] of checkInCorrect.entries()) {
            const answers = questions.map((q, n) => ({ question: q, choiceId: n < correct ? correctChoice(q).id : wrongChoice(q, makeRandom(500 + i)).id }));
            await saveAttempt(manager, PEER_IDS[i % PEER_IDS.length], checkIn.id, { routes: {}, answers }, daysAgo(25 - (i % 20) - (d % 3)), { completed: true, currentModuleIndex: 0 });
        }
    }

    // 13. The diagnostic taken 24 times by the peers, so the diagnostic report shows a bell-shaped distribution too
    for (const [i, level] of DIAGNOSTIC_PEER_ACCURACY.entries()) {
        await saveAttempt(
            manager,
            PEER_IDS[i % PEER_IDS.length],
            diagnostic.id,
            planAdaptiveAttempt(diagnostic, () => level, makeRandom(DIAGNOSTIC_PEER_SEED + i)),
            daysAgo(29 - i),
        );
    }

    const studentEmail = ACCOUNTS.find((a) => a.id === STUDENT_ID)!.email;
    console.log(`Demo data seeded. Every account's password is ${process.env.DEMO_PASSWORD ? 'DEMO_PASSWORD from .env' : PASSWORD}.`);
    console.log(`  Returning student  ${studentEmail}`);
    console.log('  Teacher            petkan4o@example.com');
    console.log('  Admin              alex_mehandzhiyska@protonmail.com');
    console.log(`  Study plan         goal 1400, test date ${testDate}`);
    if (skippedCheckIns.length) {
        console.log(`  Kept existing check-in tests for: ${skippedCheckIns.join(', ')}`);
    }
}

// ---------- entry point ----------

async function main(): Promise<void> {
    const host = process.env.DB_HOST ?? 'localhost';
    if (!['localhost', '127.0.0.1', '::1'].includes(host) && !allowRemote) {
        throw new Error(`DB_HOST is "${host}". The demo seed empties the whole database, so it only runs against a local database (add --allow-remote to override).`);
    }

    // 1. Empty the whole database
    await dataSource.initialize();
    try {
        await wipeDatabase();
    } finally {
        await dataSource.destroy();
    }
    if (isReset) {
        return;
    }

    // 2. The diagnostic and practice test, from their own seeders
    for (const seeder of ['diagnostic-test.seeder.ts', 'practice-test.seeder.ts']) {
        execFileSync(process.execPath, [require.resolve('ts-node/dist/bin'), path.join(__dirname, seeder)], { stdio: 'inherit' });
    }

    // 3. Everything else the demo needs
    await dataSource.initialize();
    try {
        await dataSource.transaction((manager) => seed(manager));
    } finally {
        await dataSource.destroy();
    }
}

main().catch((error: unknown) => {
    console.error('Demo seed failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
