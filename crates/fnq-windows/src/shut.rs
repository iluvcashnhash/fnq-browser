//! Starts a program that can compute and nothing else.
//!
//! It runs in an AppContainer without any capability: it sees no files of the person, no network and no other
//! programs. A job limits its memory, forbids it to start anything, and ends it together with whoever holds it.

use std::ffi::{OsStr, OsString, c_void};
use std::fs::File;
use std::io;
use std::mem::{size_of, size_of_val, zeroed};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::Path;
use std::ptr::{null, null_mut};
use std::sync::{Arc, Mutex, PoisonError};

use windows_sys::Win32::Foundation::{ERROR_ALREADY_EXISTS, HANDLE, HANDLE_FLAG_INHERIT, SetHandleInformation};
use windows_sys::Win32::Security::Isolation::{CreateAppContainerProfile, DeriveAppContainerSidFromAppContainerName};
use windows_sys::Win32::Security::{FreeSid, PSID, SECURITY_CAPABILITIES};
use windows_sys::Win32::System::JobObjects::{
    CreateJobObjectW, JOB_OBJECT_LIMIT_ACTIVE_PROCESS, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOB_OBJECT_LIMIT_PROCESS_MEMORY, JOB_OBJECT_UILIMIT_DESKTOP,
    JOB_OBJECT_UILIMIT_DISPLAYSETTINGS, JOB_OBJECT_UILIMIT_EXITWINDOWS, JOB_OBJECT_UILIMIT_GLOBALATOMS, JOB_OBJECT_UILIMIT_HANDLES, JOB_OBJECT_UILIMIT_READCLIPBOARD,
    JOB_OBJECT_UILIMIT_SYSTEMPARAMETERS, JOB_OBJECT_UILIMIT_WRITECLIPBOARD, JOBOBJECT_BASIC_UI_RESTRICTIONS, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectBasicUIRestrictions, JobObjectExtendedLimitInformation, SetInformationJobObject, TerminateJobObject,
};
use windows_sys::Win32::System::Threading::{
    CREATE_UNICODE_ENVIRONMENT, CreateProcessW, DETACHED_PROCESS, DeleteProcThreadAttributeList, EXTENDED_STARTUPINFO_PRESENT, GetExitCodeProcess,
    InitializeProcThreadAttributeList, LPPROC_THREAD_ATTRIBUTE_LIST, PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
    PROC_THREAD_ATTRIBUTE_JOB_LIST, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, PROCESS_INFORMATION, STARTF_USESTDHANDLES, STARTUPINFOEXW,
    UpdateProcThreadAttribute, WaitForSingleObject,
};
use windows_sys::Win32::System::WindowsProgramming::PROCESS_CREATION_CHILD_PROCESS_RESTRICTED;

use crate::{check, wide};

/// Handles are open to children only while one is being started, and one at a time.
static STARTING: Mutex<()> = Mutex::new(());

pub struct Shut {
    pub input: File,
    pub output: File,
    pub process: Process,
}

/// The job ends the program when nobody holds this or its killer any more.
pub struct Process {
    process: OwnedHandle,
    job: Arc<OwnedHandle>,
}

impl Process {
    /// Ends the program from another thread.
    pub fn killer(&self) -> impl Fn() + Clone + Send + Sync + use<> {
        let job = Arc::clone(&self.job);
        move || {
            // SAFETY: the job is open for as long as `job` lives.
            unsafe { TerminateJobObject(job.as_raw_handle(), 9) };
        }
    }

    /// Waits for the end. `None` if it has not come after so many milliseconds.
    pub fn wait(&self, most_ms: u32) -> Option<u32> {
        let mut code = 0;
        // SAFETY: the process is open, and `code` is ours.
        unsafe { (WaitForSingleObject(self.process.as_raw_handle(), most_ms) == 0 && GetExitCodeProcess(self.process.as_raw_handle(), &mut code) != 0).then_some(code) }
    }
}

/// The name under which Windows knows this kind of program.
struct Sid(PSID);

impl Sid {
    /// While one program makes the name known, another one that needs it too gets an error of some kind for a moment.
    fn new(name: &str) -> io::Result<Self> {
        let mut last = Self::once(name);
        for _ in 0..20 {
            if last.is_ok() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
            last = Self::once(name);
        }
        last
    }

    fn once(name: &str) -> io::Result<Self> {
        let name = wide(OsStr::new(name))?;
        let mut sid = null_mut();
        // SAFETY: all texts end with a 0, and `sid` is ours. An empty list of capabilities is null.
        let result = unsafe {
            match CreateAppContainerProfile(name.as_ptr(), name.as_ptr(), name.as_ptr(), null(), 0, &mut sid) {
                // As Windows makes a result of an error.
                e if e as u32 == 0x8007_0000 | ERROR_ALREADY_EXISTS => DeriveAppContainerSidFromAppContainerName(name.as_ptr(), &mut sid),
                other => other,
            }
        };
        if result < 0 || sid.is_null() { Err(io::Error::from_raw_os_error(result)) } else { Ok(Sid(sid)) }
    }
}

impl Drop for Sid {
    fn drop(&mut self) {
        // SAFETY: both ways of getting it say to free it like this.
        unsafe { FreeSid(self.0) };
    }
}

fn job(most_kb: u64) -> io::Result<OwnedHandle> {
    // SAFETY: a job without a name and with the usual rights. The new handle is ours.
    let job = unsafe {
        let job = CreateJobObjectW(null(), null());
        check(i32::from(!job.is_null()))?;
        OwnedHandle::from_raw_handle(job)
    };
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_ACTIVE_PROCESS | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_PROCESS_MEMORY;
    limits.BasicLimitInformation.ActiveProcessLimit = 1;
    limits.ProcessMemoryLimit = usize::try_from(most_kb.saturating_mul(1024)).unwrap_or(usize::MAX);
    let screen = JOBOBJECT_BASIC_UI_RESTRICTIONS {
        UIRestrictionsClass: JOB_OBJECT_UILIMIT_DESKTOP
            | JOB_OBJECT_UILIMIT_DISPLAYSETTINGS
            | JOB_OBJECT_UILIMIT_EXITWINDOWS
            | JOB_OBJECT_UILIMIT_GLOBALATOMS
            | JOB_OBJECT_UILIMIT_HANDLES
            | JOB_OBJECT_UILIMIT_READCLIPBOARD
            | JOB_OBJECT_UILIMIT_SYSTEMPARAMETERS
            | JOB_OBJECT_UILIMIT_WRITECLIPBOARD,
    };
    // SAFETY: each structure goes with its own number and size.
    unsafe {
        check(SetInformationJobObject(job.as_raw_handle(), JobObjectExtendedLimitInformation, (&raw const limits).cast(), size_of_val(&limits) as u32))?;
        check(SetInformationJobObject(job.as_raw_handle(), JobObjectBasicUIRestrictions, (&raw const screen).cast(), size_of_val(&screen) as u32))?;
    }
    Ok(job)
}

/// The list of special wishes for a new process. It only points to the values, so they have to outlive it.
struct Wishes(Vec<usize>);

impl Wishes {
    fn new(count: u32) -> io::Result<Self> {
        let mut size = 0;
        // SAFETY: the first call only asks for the size. The second gets a block of that size, aligned for pointers.
        unsafe {
            InitializeProcThreadAttributeList(null_mut(), count, 0, &mut size);
            let mut room = Wishes(vec![0; size.div_ceil(size_of::<usize>())]);
            check(InitializeProcThreadAttributeList(room.list(), count, 0, &mut size))?;
            Ok(room)
        }
    }

    fn list(&mut self) -> LPPROC_THREAD_ATTRIBUTE_LIST {
        self.0.as_mut_ptr().cast()
    }

    /// # Safety
    /// `value` must be what `kind` calls for, and outlive the list.
    unsafe fn add<T: ?Sized>(&mut self, kind: u32, value: &T) -> io::Result<()> {
        // SAFETY: the caller promises the type and the life of `value`.
        check(unsafe { UpdateProcThreadAttribute(self.list(), 0, kind as usize, (&raw const *value).cast::<c_void>(), size_of_val(value), null_mut(), null()) })
    }
}

impl Drop for Wishes {
    fn drop(&mut self) {
        // SAFETY: it was made by the matching call.
        unsafe { DeleteProcThreadAttributeList(self.list()) };
    }
}

/// Only plain words and paths are needed, so nothing that would have to be escaped is taken.
fn line(program: &Path, words: &[&OsStr]) -> io::Result<Vec<u16>> {
    let mut all = OsString::new();
    for (i, word) in [program.as_os_str()].iter().chain(words).enumerate() {
        let text = word.to_string_lossy();
        if text.contains('"') || text.ends_with('\\') {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        all.push(if i == 0 { "\"" } else { " \"" });
        all.push(word);
        all.push("\"");
    }
    wide(&all)
}

/// Starts `program` shut in, with nothing but a way in and a way out. `name` stays the same for one program.
pub fn start(name: &str, program: &Path, words: &[&OsStr], most_kb: u64) -> io::Result<Shut> {
    let one = STARTING.lock().unwrap_or_else(PoisonError::into_inner);
    let sid = Sid::new(name)?;
    let job = job(most_kb)?;
    let known = |name: &str| std::env::var_os(name).ok_or(io::ErrorKind::NotFound);
    let system = known("SystemRoot")?;
    // The system folder is all that it needs to know of this computer. Windows itself asks for the other one, to put
    // the program's own empty folder in its place. The names go by the alphabet, and the list ends with two 0.
    let mut knows = Vec::new();
    for (name, value) in [("LOCALAPPDATA=", &known("LOCALAPPDATA")?), ("SystemRoot=", &system)] {
        let mut line = OsString::from(name);
        line.push(value);
        knows.extend(wide(&line)?);
    }
    knows.push(0);
    let (program_text, mut line, folder) = (wide(program.as_os_str())?, line(program, words)?, wide(&system)?);

    let (their_input, input) = io::pipe()?;
    let (output, their_output) = io::pipe()?;
    let (their_input, their_output) = (OwnedHandle::from(their_input), OwnedHandle::from(their_output));
    let nowhere = File::options().write(true).open("NUL")?;
    let theirs: [HANDLE; 3] = [their_input.as_raw_handle(), their_output.as_raw_handle(), nowhere.as_raw_handle()];

    let rights = SECURITY_CAPABILITIES { AppContainerSid: sid.0, Capabilities: null_mut(), CapabilityCount: 0, Reserved: 0 };
    let (jobs, alone): ([HANDLE; 1], u32) = ([job.as_raw_handle()], PROCESS_CREATION_CHILD_PROCESS_RESTRICTED);
    let mut wishes = Wishes::new(4)?;
    // SAFETY: every value has the type that its number calls for, and all of them are declared before `wishes` is used.
    unsafe {
        wishes.add(PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, &rights)?;
        wishes.add(PROC_THREAD_ATTRIBUTE_HANDLE_LIST, &theirs)?;
        wishes.add(PROC_THREAD_ATTRIBUTE_JOB_LIST, &jobs)?;
        wishes.add(PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY, &alone)?;
    }
    // SAFETY: zeros are what both structures start with.
    let (mut start, mut made): (STARTUPINFOEXW, PROCESS_INFORMATION) = unsafe { (zeroed(), zeroed()) };
    start.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
    start.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    [start.StartupInfo.hStdInput, start.StartupInfo.hStdOutput, start.StartupInfo.hStdError] = theirs;
    start.lpAttributeList = wishes.list();

    let open = |yes: bool| -> io::Result<()> {
        for handle in theirs {
            // SAFETY: all three are open until the end of this function.
            check(unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, if yes { HANDLE_FLAG_INHERIT } else { 0 }) })?;
        }
        Ok(())
    };
    // SAFETY: all texts end with a 0, `line` may be written to, and everything outlives the call.
    let result = open(true).and_then(|()| {
        check(unsafe {
            CreateProcessW(
                program_text.as_ptr(),
                line.as_mut_ptr(),
                null(),
                null(),
                1,
                // Without a console: that would be a second program in the job.
                EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | DETACHED_PROCESS,
                knows.as_ptr().cast(),
                folder.as_ptr(),
                &start.StartupInfo,
                &mut made,
            )
        })
    });
    let _ = open(false);
    drop(one);
    result?;
    // SAFETY: both handles are new and ours. That of the thread is not needed.
    let process = unsafe {
        drop(OwnedHandle::from_raw_handle(made.hThread));
        OwnedHandle::from_raw_handle(made.hProcess)
    };
    Ok(Shut { input: OwnedHandle::from(input).into(), output: OwnedHandle::from(output).into(), process: Process { process, job: Arc::new(job) } })
}
