use std::io;

use rustix::process::{Resource, Rlimit, setrlimit};
use seccompiler::{
    BpfProgram, SeccompAction, SeccompCmpArgLen as Len, SeccompCmpOp as Op, SeccompCondition as If, SeccompFilter, SeccompRule, TargetArch, apply_filter,
};

/// More than whoever holds the program lets it use, because this counts what is only set aside as well.
const ADDRESSES: u64 = 8 * 1024 * 1024 * 1024;

/// Work with what is open already, memory, threads, time and chance. Nothing here takes a name of a file, an address
/// or another program.
const ALLOWED: &[i64] = &[
    libc::SYS_read,
    libc::SYS_readv,
    libc::SYS_write,
    libc::SYS_writev,
    libc::SYS_close,
    libc::SYS_fstat,
    libc::SYS_lseek,
    libc::SYS_ppoll,
    libc::SYS_brk,
    libc::SYS_mmap,
    libc::SYS_mremap,
    libc::SYS_munmap,
    libc::SYS_mprotect,
    libc::SYS_madvise,
    // Comes to nothing: the second filter answers that this Linux does not know it. Then the C library takes `clone`.
    libc::SYS_clone3,
    libc::SYS_futex,
    libc::SYS_set_robust_list,
    libc::SYS_rseq,
    libc::SYS_sched_getaffinity,
    libc::SYS_sched_yield,
    libc::SYS_gettid,
    libc::SYS_getpid,
    libc::SYS_sigaltstack,
    libc::SYS_rt_sigaction,
    libc::SYS_rt_sigprocmask,
    libc::SYS_rt_sigreturn,
    libc::SYS_restart_syscall,
    libc::SYS_clock_gettime,
    libc::SYS_clock_nanosleep,
    libc::SYS_nanosleep,
    libc::SYS_gettimeofday,
    libc::SYS_getrandom,
    libc::SYS_exit,
    libc::SYS_exit_group,
    #[cfg(target_arch = "x86_64")]
    libc::SYS_poll,
];

fn build(rules: impl IntoIterator<Item = (i64, Vec<SeccompRule>)>, others: SeccompAction, these: SeccompAction) -> Result<BpfProgram, seccompiler::BackendError> {
    let arch = TargetArch::try_from(std::env::consts::ARCH)?;
    SeccompFilter::new(rules.into_iter().collect(), others, these, arch)?.try_into()
}

fn filters() -> Result<[BpfProgram; 2], seccompiler::BackendError> {
    let one = |test: If| -> Result<Vec<SeccompRule>, seccompiler::BackendError> { Ok(vec![SeccompRule::new(vec![test])?]) };
    let thread = libc::CLONE_THREAD as u64;
    let mut rules: Vec<(i64, Vec<SeccompRule>)> = ALLOWED.iter().map(|call| (*call, Vec::new())).collect();
    rules.extend([
        // New threads, but no new programs.
        (libc::SYS_clone, one(If::new(0, Len::Qword, Op::MaskedEq(thread), thread)?)?),
        // Names for threads.
        (libc::SYS_prctl, one(If::new(0, Len::Dword, Op::Eq, libc::PR_SET_NAME as u64)?)?),
        // Ending itself after an error, and nobody else.
        (libc::SYS_tgkill, one(If::new(0, Len::Dword, Op::Eq, std::process::id().into())?)?),
    ]);
    Ok([
        build([(libc::SYS_clone3, Vec::new())], SeccompAction::Allow, SeccompAction::Errno(libc::ENOSYS as u32))?,
        build(rules, SeccompAction::Errno(libc::EPERM as u32), SeccompAction::Allow)?,
    ])
}

/// Gives up everything but [`ALLOWED`] for good. No right and no other program is needed for that.
pub fn enter() -> io::Result<()> {
    let limit = |what, most| setrlimit(what, Rlimit { current: Some(most), maximum: Some(most) });
    limit(Resource::As, ADDRESSES)?;
    // What it has read must not end up on the disk if it falls over.
    limit(Resource::Core, 0)?;
    for filter in filters().map_err(io::Error::other)? {
        apply_filter(&filter).map_err(io::Error::other)?;
    }
    Ok(())
}
