package com.datn.questionbank.service;

import com.datn.questionbank.dto.ImportDto.*;
import com.datn.questionbank.entity.Question.*;
import com.datn.questionbank.entity.QuestionImportItem.SourceMethod;
import com.datn.questionbank.entity.QuestionImportJob.*;
import com.datn.questionbank.repository.*;
import com.datn.questionbank.security.QuestionActor;
import org.apache.pdfbox.pdmodel.*;
import org.apache.pdfbox.pdmodel.font.*;
import org.apache.pdfbox.pdmodel.graphics.image.LosslessFactory;
import org.apache.poi.xwpf.usermodel.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.namedparam.*;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.*;
import java.util.*;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties={"eureka.client.enabled=false","spring.cloud.discovery.enabled=false",
        "jwt.secret=test-only-jwt-key-32-bytes-or-longer-never-production",
        "question-bank.internal-token=isolated-test-service-token"})
@AutoConfigureMockMvc
@EnabledIfEnvironmentVariable(named="QB_TEST_DATABASE",matches="true")
@Transactional
class QuestionImportPersistenceTest {
    @Autowired QuestionImportService imports;
    @Autowired QuestionService questions;
    @Autowired QuestionRepository questionRepo;
    @Autowired CategoryRepository categories;
    @Autowired NamedParameterJdbcTemplate jdbc;
    @Autowired MockMvc http;
    @MockBean AuthIdentityClient identities;
    QuestionActor owner=new QuestionActor(UUID.randomUUID(),"TEACHER",false);
    QuestionActor other=new QuestionActor(UUID.randomUUID(),"TEACHER",false);
    UUID category;
    @BeforeEach void setup(){category=categories.findAll().getFirst().getId();}
    int fails(Runnable call){return assertThrows(ResponseStatusException.class,call::run).getStatusCode().value();}
    long jobsCount(){return jdbc.queryForObject("select count(*) from question_import_jobs",java.util.Map.of(),Long.class);}

    static final String TEMPLATE="""
            Câu 1: Thủ đô của Việt Nam là?
            A. Huế
            B. Hà Nội
            Đáp án: B
            Giải thích: Từ năm 1010.
            Câu 2: Số nguyên tố nhỏ nhất?
            A. 1
            B. 2
            C. 3
            """;
    static byte[] docx(String text,boolean pageBreakBeforeSecond) throws IOException {
        try(var doc=new XWPFDocument();var out=new ByteArrayOutputStream()){
            for(String line:text.strip().split("\n")){var p=doc.createParagraph();var run=p.createRun();
                if(pageBreakBeforeSecond&&line.startsWith("Câu 2"))run.addBreak(BreakType.PAGE);run.setText(line);}
            doc.write(out);return out.toByteArray();}
    }
    static byte[] pdf(int pages,String... pageText) throws IOException {
        try(var doc=new PDDocument();var out=new ByteArrayOutputStream()){
            for(int i=0;i<pages;i++){var page=new PDPage();doc.addPage(page);
                if(i<pageText.length&&pageText[i]!=null)try(var cs=new PDPageContentStream(doc,page)){
                    cs.beginText();cs.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA),12);cs.setLeading(16);cs.newLineAtOffset(50,700);
                    for(String line:pageText[i].strip().split("\n")){cs.showText(line);cs.newLine();}cs.endText();}}
            doc.save(out);return out.toByteArray();}
    }
    static BufferedImage picture(String text){
        var image=new BufferedImage(1700,900,BufferedImage.TYPE_INT_RGB);var g=image.createGraphics();
        g.setColor(Color.WHITE);g.fillRect(0,0,1700,900);g.setColor(Color.BLACK);
        g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING,RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
        g.setFont(new Font("Arial",Font.PLAIN,44));int y=80;for(String line:text.strip().split("\n")){g.drawString(line,60,y);y+=70;}
        g.dispose();return image;
    }
    static byte[] scannedPdf(String text) throws IOException {
        try(var doc=new PDDocument();var out=new ByteArrayOutputStream()){var page=new PDPage();doc.addPage(page);
            var image=LosslessFactory.createFromImage(doc,picture(text));
            try(var cs=new PDPageContentStream(doc,page)){cs.drawImage(image,0,300,612,324);}
            doc.save(out);return out.toByteArray();}
    }
    ImportJobResponse run(String name,byte[] bytes,UUID categoryId){
        var job=imports.upload(new MockMultipartFile("file",name,"application/octet-stream",bytes),categoryId,null,owner);
        assertEquals(Status.PROCESSING,job.status());
        imports.process(job.id(),bytes,owner.userId());
        return imports.get(job.id(),owner);
    }
    List<ImportItemResponse> items(UUID job,ItemFilter filter){return imports.items(job,filter,PageRequest.of(0,100),owner).getContent();}
    static boolean tesseract(){try{return new ProcessBuilder("tesseract","--version").start().waitFor()==0;}catch(Exception e){return false;}}

    @Test void importCanActivateRightAwayWithoutReview() throws Exception {
        var job=run("kich-hoat.docx",docx(TEMPLATE,false),category);
        var ready=items(job.id(),ItemFilter.IMPORTABLE);assertEquals(1,ready.size());
        var result=imports.importItems(job.id(),new ImportRequest(List.of(ready.getFirst().id()),null,true),owner);
        var q=questionRepo.findById(result.imported().getFirst().questionId()).orElseThrow();
        assertEquals(QuestionStatus.ACTIVE,q.getStatus());assertEquals(CreationMethod.IMPORT,q.getCreationMethod());
        // Invalid items are still never imported, activated or not.
        assertEquals(List.of("ALREADY_IMPORTED","INVALID"),imports.importItems(job.id(),new ImportRequest(null,null,true),owner).skipped().stream().map(SkippedItem::reason).toList());
    }

    @Test void excelAndWordTemplatesImportEveryQuestionTypeIncludingSpeaking() throws Exception {
        var sheet=run("mau.xlsx",ImportTemplates.excel(),category);
        assertEquals(Status.READY,sheet.status());assertEquals(FileKind.XLSX,sheet.fileKind());
        var rows=items(sheet.id(),ItemFilter.ALL);
        assertEquals(List.of(QuestionType.MULTIPLE_CHOICE,QuestionType.TRUE_FALSE,QuestionType.SHORT_ANSWER,QuestionType.ESSAY,QuestionType.SPEAKING,QuestionType.MULTIPLE_RESPONSE,QuestionType.TRUE_FALSE_GROUP,QuestionType.FILL_BLANK,QuestionType.MATCHING),
                rows.stream().map(ImportItemResponse::questionType).toList());
        assertTrue(rows.get(0).options().get(0).correct());assertEquals(4,rows.get(0).options().size());
        assertTrue(rows.get(1).options().get(0).correct());assertEquals("Đúng",rows.get(1).options().get(0).content());
        assertEquals("14",rows.get(2).expectedAnswer());assertEquals(DifficultyLevel.HARD,rows.get(3).difficultyLevel());
        assertTrue(rows.get(3).explanation().contains("Gợi ý chấm"));
        assertTrue(rows.stream().allMatch(ImportItemResponse::valid));
        var mr=rows.get(5).options();assertEquals(List.of(true,false,true,false),mr.stream().map(ImportOption::correct).toList());
        var tfg=rows.get(6).options();assertEquals(List.of(true,true,false,true),tfg.stream().map(ImportOption::correct).toList());
        var result=imports.importItems(sheet.id(),null,owner);assertEquals(9,result.imported().size());
        var matching=questionRepo.findById(result.imported().get(8).questionId()).orElseThrow();
        assertEquals("Việt Nam => Hà Nội",matching.getOptions().get(0).getContent());
        var speaking=questionRepo.findById(result.imported().get(4).questionId()).orElseThrow();
        assertEquals(QuestionType.SPEAKING,speaking.getQuestionType());assertEquals(120,speaking.getPresentation().maxRecordSeconds());

        var word=run("mau.docx",ImportTemplates.word(),category);
        assertEquals(Status.READY,word.status());
        var wordRows=items(word.id(),ItemFilter.ALL);
        assertEquals(List.of(true,false,true,false),wordRows.get(5).options().stream().map(ImportOption::correct).toList());
        assertEquals(List.of("Đồ thị cắt trục tung tại điểm (0; 3).","Hàm số đạt giá trị nhỏ nhất bằng −1.","Hàm số đồng biến trên (−∞; 2).","Phương trình y = 0 có hai nghiệm x = 1 và x = 3."),
                wordRows.get(6).options().stream().map(ImportOption::content).toList());
        assertEquals(List.of(true,true,false,true),wordRows.get(6).options().stream().map(ImportOption::correct).toList());
        assertTrue(wordRows.stream().allMatch(ImportItemResponse::valid),()->wordRows.toString());
        assertEquals(List.of(QuestionType.MULTIPLE_CHOICE,QuestionType.TRUE_FALSE,QuestionType.SHORT_ANSWER,QuestionType.ESSAY,QuestionType.SPEAKING,QuestionType.MULTIPLE_RESPONSE,QuestionType.TRUE_FALSE_GROUP,QuestionType.FILL_BLANK,QuestionType.MATCHING),
                items(word.id(),ItemFilter.ALL).stream().map(ImportItemResponse::questionType).toList());

        String csv="\uFEFFCâu hỏi;Loại;Độ khó;A;B;Đáp án\nMặt trời mọc ở hướng nào?;trắc nghiệm;dễ;Đông;Tây;A\nThiếu đáp án;Trắc nghiệm;;X;Y;\n";
        var c=run("cau-hoi.csv",csv.getBytes(java.nio.charset.StandardCharsets.UTF_8),category);
        assertEquals(FileKind.CSV,c.fileKind());
        var csvRows=items(c.id(),ItemFilter.ALL);assertEquals(2,csvRows.size());
        assertTrue(csvRows.get(0).valid());assertTrue(csvRows.get(1).flags().contains("MISSING_CORRECT_ANSWER"));
        assertEquals(DifficultyLevel.MEDIUM,csvRows.get(1).difficultyLevel()); // default difficulty

        // The web "Export → Excel/CSV" file (same columns, comma separated, quoted cells) imports back unchanged.
        String exported="\uFEFFCâu hỏi,Loại,Độ khó,A,B,C,D,E,F,G,H,Đáp án,Giải thích\r\n"
                +"\"Thủ đô, \"\"Việt Nam\"\"?\",Trắc nghiệm,Dễ,Hà Nội,Huế,,,,,,,A,Vì đúng\r\n"
                +"Trái Đất tròn,Đúng/Sai,Trung bình,,,,,,,,,Sai,\r\n"
                +"\"Bài đọc\nNgày xưa\n\nKể lại\",Nói,Khó,,,,,,,,,Phát âm,\r\n";
        var back=items(run("xuat.csv",exported.getBytes(java.nio.charset.StandardCharsets.UTF_8),category).id(),ItemFilter.ALL);
        assertEquals(List.of(QuestionType.MULTIPLE_CHOICE,QuestionType.TRUE_FALSE,QuestionType.SPEAKING),back.stream().map(ImportItemResponse::questionType).toList());
        assertEquals("Thủ đô, \"Việt Nam\"?",back.get(0).content());assertTrue(back.get(0).options().get(0).correct());
        assertTrue(back.get(1).options().get(1).correct());assertEquals(DifficultyLevel.HARD,back.get(2).difficultyLevel());
        assertTrue(back.stream().allMatch(ImportItemResponse::valid));
    }

    @Test void aiMaterialIsTheDocumentTextAndNothingIsStored() throws Exception {
        long before=jobsCount();
        var m=imports.material(new MockMultipartFile("file","bai.docx","application/octet-stream",ImportTemplates.word()),owner);
        assertTrue(m.text().contains("Câu 1"));assertFalse(m.truncated());assertEquals("bai.docx",m.fileName());
        assertEquals(before,jobsCount());
        assertEquals(400,fails(()->imports.material(new MockMultipartFile("file","a.csv","text/csv","a,b".getBytes()),owner)));
    }

    @Test void docxReviewEditValidateAndImportAsPersonalDraftWithAudit() throws Exception {
        var job=run("de-kiem-tra.docx",docx(TEMPLATE,true),category);
        assertEquals(Status.READY,job.status());assertEquals(FileKind.DOCX,job.fileKind());assertEquals(2,job.pageCount());
        assertEquals(new ImportSummary(2,1,1,0,1,0,0),job.summary());
        var all=items(job.id(),ItemFilter.ALL);
        var first=all.get(0);var second=all.get(1);
        assertEquals(new SourceRef("de-kiem-tra.docx",1,SourceMethod.TEXT),first.source());assertEquals(2,second.source().page());
        assertTrue(first.importable());assertEquals("Từ năm 1010.",first.explanation());
        assertFalse(second.valid());assertEquals("MISSING_CORRECT_ANSWER",second.errors().getFirst().code());
        assertTrue(second.flags().contains("MISSING_CORRECT_ANSWER"));
        assertEquals(List.of(second.id()),items(job.id(),ItemFilter.INVALID).stream().map(ImportItemResponse::id).toList());

        assertEquals(404,fails(()->imports.get(job.id(),other)));
        assertEquals(404,fails(()->imports.update(job.id(),second.id(),new ItemUpdate(second.version(),null,null,null,null,null,null,null,true,null),other)));
        assertEquals(409,fails(()->imports.update(job.id(),second.id(),new ItemUpdate(second.version()+1,null,null,null,null,null,null,null,true,null),owner)));
        var fixed=imports.update(job.id(),second.id(),new ItemUpdate(second.version(),null,null,DifficultyLevel.HARD,null,
                List.of(new ImportOption("1",false,(short)0),new ImportOption("2",true,(short)1),new ImportOption("3",false,(short)2)),null,"2 chỉ chia hết cho 1 và 2",null,null),owner);
        assertTrue(fixed.valid());assertTrue(fixed.importable());assertEquals(second.version()+1,fixed.version());
        assertEquals(new ImportSummary(2,2,0,0,2,0,0),imports.validateAll(job.id(),owner));

        var result=imports.importItems(job.id(),null,owner);
        assertEquals(2,result.imported().size());assertTrue(result.skipped().isEmpty());
        var created=questionRepo.findById(result.imported().get(1).questionId()).orElseThrow();
        assertEquals(QuestionStatus.DRAFT,created.getStatus());assertEquals(CreationMethod.IMPORT,created.getCreationMethod());
        assertEquals(QuestionScope.PERSONAL,created.getScope());assertEquals(SourceType.USER_DOCUMENT,created.getSourceType());
        assertEquals("de-kiem-tra.docx · trang 2",created.getSourceLabel());assertEquals("import:"+job.id()+":"+second.id(),created.getSourceRefId());
        assertEquals(DifficultyLevel.HARD,created.getDifficultyLevel());assertEquals("2 chỉ chia hết cho 1 và 2",created.getExplanation());
        assertEquals(owner.userId(),created.getCreatedBy());
        var again=imports.importItems(job.id(),new ImportRequest(List.of(second.id(),UUID.randomUUID()),null,null),owner);
        assertEquals(List.of("ALREADY_IMPORTED","NOT_IN_JOB"),again.skipped().stream().map(SkippedItem::reason).toList());
        assertEquals(409,fails(()->imports.update(job.id(),second.id(),new ItemUpdate(fixed.version()+1,"x",null,null,null,null,null,null,null,null),owner)));
        var actions=jdbc.queryForList("SELECT action FROM question_import_events WHERE job_id=:job ORDER BY id",new MapSqlParameterSource("job",job.id()),String.class);
        assertEquals(List.of("UPLOADED","EXTRACTED","ITEM_UPDATED","VALIDATED","IMPORTED","IMPORTED"),actions);
        imports.discard(job.id(),owner);
        assertEquals(409,fails(()->imports.validateAll(job.id(),owner)));
        assertTrue(questionRepo.findById(created.getId()).isPresent());
    }

    @Test void flaggedItemsNeedExplicitReviewAndMissingCategoryBlocksImport() throws Exception {
        var job=run("en.pdf",pdf(1,"""
                Question 1: Pick one
                A. Red
                C. Blue
                Answer: A
                """),null);
        assertEquals(Status.READY,job.status(),job.failureReason());
        assertEquals(FileKind.PDF,job.fileKind());assertEquals(0,job.ocrPageCount());
        var parsedItems=items(job.id(),ItemFilter.ALL);
        assertEquals(1,parsedItems.size(),"job summary: "+job.summary());
        var item=parsedItems.getFirst();
        assertTrue(item.reviewRequired());assertTrue(item.flags().contains("OPTION_SEQUENCE_GAP"));
        assertEquals("CATEGORY_REQUIRED",item.errors().getFirst().code());
        assertEquals(List.of("INVALID"),imports.importItems(job.id(),null,owner).skipped().stream().map(SkippedItem::reason).toList());
        var withCategory=imports.update(job.id(),item.id(),new ItemUpdate(item.version(),null,null,null,category,null,null,null,null,null),owner);
        assertTrue(withCategory.valid());assertFalse(withCategory.importable());
        assertEquals(List.of(item.id()),items(job.id(),ItemFilter.NEEDS_REVIEW).stream().map(ImportItemResponse::id).toList());
        assertEquals(List.of("NEEDS_REVIEW"),imports.importItems(job.id(),null,owner).skipped().stream().map(SkippedItem::reason).toList());
        imports.update(job.id(),item.id(),new ItemUpdate(withCategory.version(),null,null,null,null,null,null,null,true,null),owner);
        assertEquals(1,imports.importItems(job.id(),null,owner).imported().size());
    }

    @Test void limitsAndUnsupportedFilesFailClearly() throws Exception {
        assertEquals(400,fails(()->imports.upload(new MockMultipartFile("file","a.txt","text/plain","Câu 1: x".getBytes()),null,null,owner)));
        assertEquals(400,fails(()->imports.upload(new MockMultipartFile("file","a.docx","application/octet-stream",new byte[0]),null,null,owner)));
        var onePage=pdf(1,"x");
        assertEquals(403,fails(()->imports.upload(new MockMultipartFile("file","a.pdf","application/pdf",onePage),null,null,new QuestionActor(UUID.randomUUID(),"STUDENT",false))));
        var tooLong=run("long.pdf",pdf(31,"Question 1: x"),null);
        assertEquals(Status.FAILED,tooLong.status());assertEquals("Tài liệu vượt 30 trang",tooLong.failureReason());
        var noTemplate=run("plain.pdf",pdf(1,"Just some notes without the template lines here"),null);
        assertEquals(Status.FAILED,noTemplate.status());assertTrue(noTemplate.failureReason().startsWith("Không nhận diện"));
        assertEquals(409,fails(()->imports.importItems(noTemplate.id(),null,owner)));
        http.perform(get("/question-imports").header("X-Service-Token","isolated-test-service-token").header("X-Question-Owner-Id",owner.userId()))
                .andExpect(status().isForbidden());
    }

    @Test void adminStatsShowQuestionsAndAiUsageToSystemAdministratorsOnly() throws Exception {
        run("mau.xlsx",ImportTemplates.excel(),category);
        var admin="Bearer "+io.jsonwebtoken.Jwts.builder().subject(UUID.randomUUID().toString()).claim("type","access").claim("role","ADMIN").claim("systemPrivilege","ADMIN")
                .expiration(new Date(System.currentTimeMillis()+60000)).signWith(io.jsonwebtoken.security.Keys.hmacShaKeyFor(
                        "test-only-jwt-key-32-bytes-or-longer-never-production".getBytes(java.nio.charset.StandardCharsets.UTF_8))).compact();
        http.perform(get("/questions/admin/stats").header("Authorization",admin)).andExpect(status().isOk())
                .andExpect(jsonPath("$.importJobs").value(org.hamcrest.Matchers.greaterThanOrEqualTo(1))).andExpect(jsonPath("$.perDay.length()").value(30))
                .andExpect(jsonPath("$.ai.jobs").isNumber());
        http.perform(get("/questions/admin/stats").header("Authorization",jwt(owner))).andExpect(status().isForbidden());
    }

    String jwt(QuestionActor actor){
        return "Bearer "+io.jsonwebtoken.Jwts.builder().subject(actor.userId().toString()).claim("type","access").claim("role",actor.role())
                .expiration(new Date(System.currentTimeMillis()+60000)).signWith(io.jsonwebtoken.security.Keys.hmacShaKeyFor(
                        "test-only-jwt-key-32-bytes-or-longer-never-production".getBytes(java.nio.charset.StandardCharsets.UTF_8))).compact();
    }
    @Test @Transactional(propagation=org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    void httpUploadExtractsAsynchronouslyAfterCommitThenImports() throws Exception {
        var body=http.perform(multipart("/question-imports").file(new MockMultipartFile("file","async.docx","application/octet-stream",docx(TEMPLATE,false)))
                .param("categoryId",category.toString()).param("defaultDifficulty","EASY").header("Authorization",jwt(owner)))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.status").value("PROCESSING")).andReturn().getResponse().getContentAsString();
        String id=new com.fasterxml.jackson.databind.ObjectMapper().readTree(body).get("id").asText();
        String state="PROCESSING";
        for(int i=0;i<100&&state.equals("PROCESSING");i++){Thread.sleep(100);
            state=new com.fasterxml.jackson.databind.ObjectMapper().readTree(http.perform(get("/question-imports/"+id).header("Authorization",jwt(owner)))
                    .andReturn().getResponse().getContentAsString()).get("status").asText();}
        assertEquals("READY",state);
        http.perform(get("/question-imports/"+id).header("Authorization",jwt(other))).andExpect(status().isNotFound());
        http.perform(get("/question-imports/"+id+"/items").param("filter","IMPORTABLE").header("Authorization",jwt(owner)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.totalElements").value(1)).andExpect(jsonPath("$.content[0].difficultyLevel").value("EASY"))
                .andExpect(jsonPath("$.content[0].options[1].correct").value(true)).andExpect(jsonPath("$.content[0].source.fileName").value("async.docx"));
        http.perform(post("/question-imports/"+id+"/import").header("Authorization",jwt(owner)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.imported.length()").value(1)).andExpect(jsonPath("$.skipped[0].reason").value("INVALID"));
        http.perform(get("/question-imports").header("Authorization",jwt(owner))).andExpect(status().isOk()).andExpect(jsonPath("$.content[0].summary.imported").value(1));
    }
    static final File FONT=new File("/System/Library/Fonts/Supplemental/Arial.ttf");
    /** Text PDF drawn with PDFBox, rendered to a raster and re-wrapped as an image-only "scan". Rows: {x, y, text}. */
    static byte[] renderedScan(Object[][] rows) throws IOException {
        BufferedImage raster;
        try(var doc=new PDDocument()){var page=new PDPage();doc.addPage(page);var font=PDType0Font.load(doc,FONT);
            try(var cs=new PDPageContentStream(doc,page)){for(var row:rows){cs.beginText();cs.setFont(font,12);
                cs.newLineAtOffset(((Number)row[0]).floatValue(),((Number)row[1]).floatValue());cs.showText((String)row[2]);cs.endText();}}
            raster=new org.apache.pdfbox.rendering.PDFRenderer(doc).renderImageWithDPI(0,200,org.apache.pdfbox.rendering.ImageType.GRAY);}
        try(var doc=new PDDocument();var out=new ByteArrayOutputStream()){var page=new PDPage();doc.addPage(page);
            var image=LosslessFactory.createFromImage(doc,raster);
            try(var cs=new PDPageContentStream(doc,page)){cs.drawImage(image,0,0,page.getMediaBox().getWidth(),page.getMediaBox().getHeight());}
            doc.save(out);return out.toByteArray();}
    }

    @Test void ocrMergedQuestionLinesAreSplitIntoSeparateItems() throws Exception {
        Assumptions.assumeTrue(tesseract()&&FONT.isFile(),"cần tesseract CLI và font Arial có dấu tiếng Việt");
        // "Câu 2" shares a baseline with Q1's answer and the leading is tight, so OCR reads them as one line.
        var job=run("dinh-dong.pdf",renderedScan(new Object[][]{
                {40,740,"Câu 1: Thủ đô của Việt Nam là?"},{40,726,"A. Huế    B. Hà Nội"},
                {40,712,"Đáp án: B"},{130,712,"Câu 2: Nước sôi ở bao nhiêu độ C?"},
                {40,698,"A. 90    B. 100"},{40,684,"Đáp án: B   Câu 3. Số chẵn nhỏ nhất là?"},
                {40,670,"A. 0    B. 2"},{40,656,"Đáp án: A"}}),category);
        assertEquals(Status.READY,job.status(),job.failureReason()+" "+job.warnings());
        var all=items(job.id(),ItemFilter.ALL);
        var debug=all.stream().map(ImportItemResponse::rawText).toList().toString();
        assertEquals(3,all.size(),debug);
        assertTrue(all.get(0).content().contains("Việt Nam"),debug);assertTrue(all.get(1).content().contains("Nước sôi"),debug);
        assertTrue(all.get(2).content().contains("nhỏ nhất"),debug);
        assertEquals(List.of("90","100"),all.get(1).options().stream().map(ImportOption::content).toList(),debug);
        assertEquals(List.of(1,1,0),all.stream().map(i->{for(int n=0;n<i.options().size();n++)if(i.options().get(n).correct())return n;return -1;}).toList(),debug);
        for(var item:all){assertTrue(item.reviewRequired());assertFalse(item.flags().contains("POSSIBLE_MERGED_QUESTIONS"),debug);}
    }

    @Test void scannedPdfPagesAreOcrdWithVietnameseAndAlwaysNeedReview() throws Exception {
        Assumptions.assumeTrue(tesseract(),"tesseract CLI không có trên máy test");
        var job=run("scan.pdf",scannedPdf("""
                Câu 1: Thủ đô của Việt Nam là?
                A. Huế
                B. Hà Nội
                Đáp án: B
                """),category);
        assertEquals(Status.READY,job.status(),job.failureReason()+" "+job.warnings());assertEquals(1,job.ocrPageCount());
        var item=items(job.id(),ItemFilter.ALL).getFirst();
        assertEquals(SourceMethod.OCR,item.source().method());assertTrue(item.flags().contains("OCR"));assertTrue(item.reviewRequired());
        assertTrue(item.confidence().doubleValue()>0&&item.confidence().doubleValue()<=1);
        assertTrue(item.content().contains("Việt Nam"),item.content());
        assertEquals(2,item.options().size());assertTrue(item.options().get(1).correct(),item.rawText());
        var image=new ByteArrayOutputStream();javax.imageio.ImageIO.write(picture("Câu 1: Hai cộng hai bằng mấy?\nĐáp án: 4"),"png",image);
        var png=run("anh.png",image.toByteArray(),category);
        assertEquals(FileKind.IMAGE,png.fileKind());
        var shortAnswer=items(png.id(),ItemFilter.ALL).getFirst();
        assertEquals(QuestionType.SHORT_ANSWER,shortAnswer.questionType());assertEquals("4",shortAnswer.expectedAnswer());
    }
}
