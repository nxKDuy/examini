package com.datn.questionbank.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;

class MatrixImportTest {
    private final MatrixImport noAi = new MatrixImport(null, null, (s, u) -> Optional.empty());

    private MatrixImport.Result csv(String text) { return noAi.read(text.getBytes(StandardCharsets.UTF_8), "ma-tran.csv"); }

    @Test void simpleTemplateIsReadWithoutAi() {
        var r = csv("""
                Chủ đề,Dễ,Trung bình,Khó
                Hàm số,4,3,1
                Logarit,2,2,
                Tổng,6,5,1
                Điểm mỗi câu,0.25,0.25,0.5
                """);
        assertEquals("TABLE", r.method());
        assertEquals(List.of(new MatrixImport.TopicRow("Hàm số", 4, 3, 1), new MatrixImport.TopicRow("Logarit", 2, 2, 0)), r.topics());
        assertEquals(0.5, r.points().get("HARD"));
    }

    @Test void schoolMatrixWithMergedLevelsAddsTnTlAndSkipsTime() {
        // "Nhận biết" spans TN | TL (merged cell), "Vận dụng cao" counts as HARD, time columns are ignored.
        var r = csv("""
                TT,Nội dung kiến thức,Nhận biết,,Thông hiểu,,Vận dụng,Vận dụng cao,Thời gian (phút),Tổng
                ,,TN,TL,TN,TL,TL,TL,,
                1,Đạo hàm,3,1,2,1,1,0,20,8
                2,Tích phân,2,0,2,0,1,1,15,6
                ,Tỉ lệ %,40,,30,,20,10,,
                """);
        assertEquals("TABLE", r.method());
        assertEquals(List.of(new MatrixImport.TopicRow("Đạo hàm", 4, 3, 1), new MatrixImport.TopicRow("Tích phân", 2, 2, 2)), r.topics());
    }

    @Test void tableWithoutLevelsFallsBackToAiAndExplainsWhenThereIsNone() {
        var e = assertThrows(ResponseStatusException.class, () -> csv("a,b\nc,d\n"));
        assertEquals(503, e.getStatusCode().value());
    }

    @Test void aiAnswerIsBoundedAndMerged() throws Exception {
        var n = new ObjectMapper().readTree("""
                {"topics":[{"name":"Hàm số","EASY":3,"MEDIUM":999},{"name":"Hàm số","HARD":1},{"name":"","EASY":2},{"name":"Rỗng"}],
                 "points":{"EASY":0.25,"HARD":-1},"note":"Ô dòng 3 bị mờ"}
                """);
        var r = MatrixImport.parseAi(n);
        assertEquals(List.of(new MatrixImport.TopicRow("Hàm số", 3, 200, 1)), r.topics());
        assertEquals(1, r.points().size());
        assertTrue(r.notes().contains("Ô dòng 3 bị mờ"));
    }

    @Test void levelHeadersAreRecognisedInBothVocabularies() {
        assertEquals(MatrixImport.Level.EASY, MatrixImport.levelOf("NHẬN BIẾT"));
        assertEquals(MatrixImport.Level.MEDIUM, MatrixImport.levelOf("Trung bình"));
        assertEquals(MatrixImport.Level.HARD, MatrixImport.levelOf("Vận dụng cao"));
        assertNull(MatrixImport.levelOf("Đề số 1"));
        assertEquals(3, MatrixImport.count("3 câu"));
    }
}
