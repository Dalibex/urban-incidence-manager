package es.uma.urbanpulse.shared.storage;

import java.io.IOException;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayList;
import java.util.List;

/**
 * Keeps every file under a base folder, the {@code evidence_data} volume: the storage of
 * development and the tests, and the source of the copy to Cloudinary (ADR-0027).
 */
public class LocalFsStorage implements StorageService {

    private final Path basePath;

    public LocalFsStorage(Path basePath) {
        this.basePath = basePath;
    }

    @Override
    public String put(byte[] content) {
        var key = StorageKeys.newKey();
        write(key, content);
        return key;
    }

    /**
     * Writes a temporary file and then renames it to the key, so a copy cut halfway leaves no
     * partial file under the key that a second run would take as copied.
     */
    @Override
    public void put(String key, byte[] content) {
        var target = fileOf(key);
        var partial = basePath.resolve("." + key + ".partial");
        try {
            Files.createDirectories(basePath);
            if (Files.exists(target)) {
                throw new StorageException("There is already content for " + key);
            }
            Files.write(partial, content);
            Files.move(partial, target, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException e) {
            throw new StorageException("Could not store the content of " + key, e);
        }
    }

    private void write(String key, byte[] content) {
        try {
            Files.createDirectories(basePath);
            Files.write(basePath.resolve(key), content, StandardOpenOption.CREATE_NEW);
        } catch (FileAlreadyExistsException e) {
            throw new StorageException("There is already content for " + key, e);
        } catch (IOException e) {
            throw new StorageException("Could not store the content of " + key, e);
        }
    }

    @Override
    public byte[] get(String key) {
        var file = fileOf(key);
        try {
            return Files.readAllBytes(file);
        } catch (NoSuchFileException e) {
            throw new StorageException("There is no content for " + key, e);
        } catch (IOException e) {
            throw new StorageException("Could not read the content of " + key, e);
        }
    }

    @Override
    public boolean exists(String key) {
        return Files.isRegularFile(fileOf(key));
    }

    @Override
    public void delete(String key) {
        var file = fileOf(key);
        try {
            Files.deleteIfExists(file);
        } catch (IOException e) {
            throw new StorageException("Could not delete the content of " + key, e);
        }
    }

    /** Every file of the base folder named by a key, with its last modification as when stored. */
    @Override
    public List<StoredFile> list() {
        if (!Files.isDirectory(basePath)) {
            return List.of();
        }
        var files = new ArrayList<StoredFile>();
        try (var entries = Files.newDirectoryStream(basePath)) {
            for (var entry : entries) {
                var fileName = entry.getFileName();
                if (fileName == null) {
                    continue;
                }
                var name = fileName.toString();
                var attributes = Files.readAttributes(entry, BasicFileAttributes.class);
                if (StorageKeys.isKey(name) && attributes.isRegularFile()) {
                    files.add(new StoredFile(name, attributes.lastModifiedTime().toInstant()));
                }
            }
        } catch (IOException e) {
            throw new StorageException("Could not list the stored files", e);
        }
        return files;
    }

    /** The file of a key, which can never name a path outside the base folder. */
    private Path fileOf(String key) {
        return basePath.resolve(StorageKeys.require(key));
    }
}
