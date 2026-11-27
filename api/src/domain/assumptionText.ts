// A suggested assumption must be something in the world that a news report could confirm or contradict. A sentence
// about what the person themselves will do ("I will graduate", "I can learn Python") can never be tested by news,
// so it would sit on their plan forever and never fire.
const ABOUT_THE_PERSON = /^\s*(i|my\s+\w+)\s+(will|shall|am|can|could|would|plan\s+to|want\s+to|intend\s+to|should|must)\b/i;

export const aboutThePerson = (statement: string): boolean => ABOUT_THE_PERSON.test(statement);
