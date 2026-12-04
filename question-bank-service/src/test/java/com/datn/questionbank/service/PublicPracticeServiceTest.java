package com.datn.questionbank.service;

import com.datn.questionbank.dto.QuestionDto.OptionResponse;
import com.datn.questionbank.dto.QuestionDto.QuestionResponse;
import com.datn.questionbank.entity.Question;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class PublicPracticeServiceTest {
    private final PublicPracticeService service = new PublicPracticeService(null, null, new ObjectMapper());
    private final UUID a = UUID.randomUUID(), b = UUID.randomUUID(), c = UUID.randomUUID(), d = UUID.randomUUID();

    private QuestionResponse question(Question.QuestionType type, List<OptionResponse> options, String expected) {
        return QuestionResponse.builder().id(UUID.randomUUID()).content("?").questionType(type).options(options)
                .expectedAnswer(expected).explanation("Vì vậy").build();
    }

    @Test void singleChoiceRevealsKeyAndExplanation() {
        var q = question(Question.QuestionType.MULTIPLE_CHOICE, List.of(new OptionResponse(a, "A", false, (short) 1), new OptionResponse(b, "B", true, (short) 2)), null);
        var wrong = service.score(q.id(), q, a.toString());
        assertFalse(wrong.correct());
        assertEquals(List.of(b), wrong.correctOptionIds());
        assertEquals(List.of("B"), wrong.correctAnswers());
        assertEquals("Vì vậy", wrong.explanation());
        assertTrue(service.score(q.id(), q, b.toString()).correct());
    }

    @Test void multipleResponseNeedsTheExactSet() {
        var q = question(Question.QuestionType.MULTIPLE_RESPONSE, List.of(new OptionResponse(a, "A", true, (short) 1), new OptionResponse(b, "B", true, (short) 2), new OptionResponse(c, "C", false, (short) 3)), null);
        assertEquals(0, service.score(q.id(), q, "[\"" + a + "\"]").share());
        assertTrue(service.score(q.id(), q, "[\"" + a + "\",\"" + b + "\"]").correct());
    }

    @Test void trueFalseGroupUsesTheThptScale() {
        var q = question(Question.QuestionType.TRUE_FALSE_GROUP, List.of(new OptionResponse(a, "a", true, (short) 1), new OptionResponse(b, "b", false, (short) 2),
                new OptionResponse(c, "c", true, (short) 3), new OptionResponse(d, "d", false, (short) 4)), null);
        var three = service.score(q.id(), q, "{\"" + a + "\":true,\"" + b + "\":false,\"" + c + "\":true,\"" + d + "\":true}");
        assertEquals(0.5, three.share());
        assertFalse(three.parts().get(d.toString()));
    }

    @Test void shortAnswerAndBlanksNormalizeSpacingAndCase() {
        var s = question(Question.QuestionType.SHORT_ANSWER, List.of(), "Hà  Nội");
        assertTrue(service.score(s.id(), s, " Hà Nội ").correct());
        var f = question(Question.QuestionType.FILL_BLANK, List.of(new OptionResponse(a, "cat|kitten", null, (short) 1), new OptionResponse(b, "dog", null, (short) 2)), null);
        assertEquals(0.5, service.score(f.id(), f, "{\"" + a + "\":\"Kitten\"}").share());
    }
}
